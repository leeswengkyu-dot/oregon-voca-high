-- 학생 진행 ID는 유지하면서 학생용 과정을 고1 / 고2~3 두 과정으로 재편합니다.
begin;

alter table ovh.levels drop constraint if exists levels_id_check;
alter table ovh.levels add constraint levels_id_check check (id in ('prep','grade1','grade2','grade3','grade23'));
update ovh.levels set sort_order=sort_order+20 where id in ('prep','grade1','grade2','grade3');

insert into ovh.levels(id,name_ko,grade_min,grade_max,expected_words,sort_order,status)
values ('grade23','고2~3 파이널 빈출 400',11,12,400,2,'published')
on conflict(id) do update set name_ko=excluded.name_ko,grade_min=excluded.grade_min,grade_max=excluded.grade_max,
 expected_words=excluded.expected_words,sort_order=excluded.sort_order,status=excluded.status;

update ovh.levels set name_ko='고1 핵심 200',grade_min=10,grade_max=10,expected_words=200,sort_order=1,status='published' where id='grade1';
update ovh.levels set status='archived',sort_order=10 where id='prep';
update ovh.levels set status='archived',sort_order=11 where id='grade2';
update ovh.levels set status='archived',sort_order=12 where id='grade3';

-- 기존 고1 Unit은 기록 보존을 위해 번호만 뒤로 옮기고 학생 화면에서는 숨깁니다.
update ovh.units set unit_no=unit_no+100,status='archived' where level_id='grade1' and id like 'grade1-%';
update ovh.units set status='archived' where level_id in ('prep','grade2','grade3');

create or replace function public.ovh_teacher_overview(p_pw text)
returns json language plpgsql security definer set search_path='' as $$
begin
 if not public.ovh__teacher_ok(p_pw) then raise exception '선생님 계정으로 로그인해 주세요';end if;
 return json_build_object(
  'classes',coalesce((select json_agg(json_build_object('id',id,'name',name) order by id) from ovh.classes),'[]'::json),
  'students',coalesce((select json_agg(x order by x.class_id,x.name) from (
   select s.id,s.class_id,s.name,s.acorns,s.badges,s.last_active,s.voice_consent,
   (select count(distinct coalesce(a.word_id,p.word_id)) from ovh.word_progress p left join ovh.word_aliases a on a.legacy_id=p.word_id join ovh.vocabulary v on v.id=coalesce(a.word_id,p.word_id) where p.student_id=s.id and p.correct>0 and (v.topic like 'prep-%' or v.stage='grade23')) as learned,
   json_build_object(
    'grade1_course',(select count(distinct v.id) from ovh.word_progress p left join ovh.word_aliases a on a.legacy_id=p.word_id join ovh.vocabulary v on v.id=coalesce(a.word_id,p.word_id) where p.student_id=s.id and p.correct>0 and v.topic like 'prep-%'),
    'grade23',(select count(distinct v.id) from ovh.word_progress p left join ovh.word_aliases a on a.legacy_id=p.word_id join ovh.vocabulary v on v.id=coalesce(a.word_id,p.word_id) where p.student_id=s.id and p.correct>0 and v.stage='grade23')
   ) as learned_by_stage,
   (select coalesce(sum(acorns),0) from ovh.activity where student_id=s.id and created_at>=now()-interval '7 days') as week_acorns,
   (select count(*) from ovh.activity where student_id=s.id and created_at>=now()-interval '7 days') as week_sessions from ovh.students s
  ) x),'[]'::json),
  'hard_words',coalesce((select json_agg(y) from (
   select p.word_id,s.class_id,sum(p.wrong) as wrong,sum(p.correct) as correct from ovh.word_progress p join ovh.students s on s.id=p.student_id
   group by p.word_id,s.class_id having sum(p.wrong)>0 order by sum(p.wrong) desc limit 60
  ) y),'[]'::json)
 );
end $$;

create or replace function public.ovh_student_assignments(p_sid uuid,p_token text)
returns json language plpgsql security definer set search_path='' as $$
declare result json;
begin
 if not public.ovh__student_ok(p_sid,p_token) then raise exception '다시 로그인해 주세요';end if;
 select coalesce(json_agg(json_build_object('unit_id',a.unit_id,'due_at',a.due_at,'title_en',u.title_en,'title_ko',u.title_ko)
 order by a.due_at nulls last,u.unit_no),'[]'::json) into result
 from ovh.assignments a join ovh.units u on u.id=a.unit_id join ovh.students s on s.class_id=a.class_id
 where s.id=p_sid and u.status='published';
 return result;
end $$;

revoke all on function public.ovh_teacher_overview(text),public.ovh_student_assignments(uuid,text) from public,anon,authenticated;
grant execute on function public.ovh_teacher_overview(text) to authenticated;
grant execute on function public.ovh_student_assignments(uuid,text) to anon,authenticated;

commit;
