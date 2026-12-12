-- 로그인 화면은 두 과정만 보여 주되 기존 네 반과 학생 기록은 그대로 보존합니다.
begin;

create or replace function public.ovh_student_enter_course(p_course text,p_name text,p_pin text)
returns json language plpgsql security definer set search_path='' as $$
declare
  s ovh.students%rowtype;
  candidate ovh.students%rowtype;
  class_ids bigint[];
  primary_class bigint;
  attempt_count int;
  limit_key text;
  has_same_name boolean:=false;
begin
  p_name:=pg_catalog.btrim(p_name);
  if p_name is null or p_name='' or pg_catalog.length(p_name)>20 then raise exception '이름을 1~20자로 입력해 주세요';end if;
  if p_pin is null or p_pin!~'^[0-9]{4}$' then raise exception '비밀번호는 숫자 4자리예요';end if;

  if p_course='grade1' then class_ids:=array[1,2]::bigint[];primary_class:=1;
  elsif p_course='grade23' then class_ids:=array[3,4]::bigint[];primary_class:=3;
  else raise exception '반을 다시 골라 주세요';
  end if;

  limit_key:='course:'||p_course||':'||p_name;
  insert into ovh.login_limits(key,attempts,started_at) values(limit_key,1,pg_catalog.now())
  on conflict(key) do update set
    attempts=case when ovh.login_limits.started_at<pg_catalog.now()-interval '15 minutes' then 1 else ovh.login_limits.attempts+1 end,
    started_at=case when ovh.login_limits.started_at<pg_catalog.now()-interval '15 minutes' then pg_catalog.now() else ovh.login_limits.started_at end
  returning attempts into attempt_count;
  if attempt_count>20 then return pg_catalog.json_build_object('error','잠시 후 다시 로그인해 주세요');end if;

  for candidate in select * from ovh.students where class_id=any(class_ids) and name=p_name order by class_id,id loop
    has_same_name:=true;
    if candidate.pin_hash=extensions.crypt(p_pin,candidate.pin_hash) then
      if s.id is not null then return pg_catalog.json_build_object('error','같은 이름의 학생이 있어요. 선생님께 문의해 주세요');end if;
      s:=candidate;
    end if;
  end loop;

  if s.id is null then
    if has_same_name then return pg_catalog.json_build_object('error','비밀번호가 맞지 않아요');end if;
    insert into ovh.students(class_id,name,pin_hash,token,token_expires_at)
    values(primary_class,p_name,extensions.crypt(p_pin,extensions.gen_salt('bf')),pg_catalog.encode(extensions.gen_random_bytes(24),'hex'),pg_catalog.now()+interval '7 days')
    returning * into s;
  else
    update ovh.students set token=pg_catalog.encode(extensions.gen_random_bytes(24),'hex'),token_expires_at=pg_catalog.now()+interval '7 days',last_active=pg_catalog.now()
    where id=s.id returning * into s;
  end if;

  delete from ovh.login_limits where key=limit_key;
  return public.ovh__student_state(s.id);
end $$;

create or replace function public.ovh_class_top10(p_sid uuid,p_token text)
returns table(rank_no bigint,name text,acorns bigint,is_me boolean)
language plpgsql security definer set search_path='' as $$
declare
  me_class bigint;
  class_ids bigint[];
begin
  if not public.ovh__student_ok(p_sid,p_token) then raise exception '다시 로그인해 주세요';end if;
  select class_id into me_class from ovh.students where id=p_sid;
  class_ids:=case when me_class=any(array[1,2]::bigint[]) then array[1,2]::bigint[]
                  when me_class=any(array[3,4]::bigint[]) then array[3,4]::bigint[]
                  else array[me_class]::bigint[] end;
  return query
  select ranked.rank_no,ranked.name,ranked.acorns,ranked.student_id=p_sid
  from (
    select s.id as student_id,s.name,s.acorns::bigint as acorns,
      row_number() over(order by s.acorns desc,s.name,s.id) as rank_no
    from ovh.students s where s.class_id=any(class_ids)
  ) ranked where ranked.rank_no<=10 order by ranked.rank_no;
end $$;

revoke all on function public.ovh_student_enter_course(text,text,text),public.ovh_class_top10(uuid,text) from public,anon,authenticated;
grant execute on function public.ovh_student_enter_course(text,text,text),public.ovh_class_top10(uuid,text) to anon,authenticated;

commit;
