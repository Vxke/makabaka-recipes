-- 玛卡巴卡菜谱 1.8。在原 Supabase 项目中以 postgres 身份运行全文。
-- 首次安装保存网页和手机密钥。升级 1.7 会另发手机密钥，旧连接仅可查看。
begin;
create schema if not exists mkbk_private;
revoke all on schema mkbk_private from public, anon, authenticated;
create table if not exists mkbk_private.cookbook (
  singleton boolean primary key default true check (singleton),
  admin_hash bytea not null,
  reader_hash bytea not null check (reader_hash <> admin_hash),
  identity_tag text not null,
  library_id text not null default '',
  history uuid[] not null default '{}',
  book jsonb,
  previous_book jsonb,
  changed_at timestamptz not null default now()
);
alter table mkbk_private.cookbook add column if not exists mobile_hash bytea
  check (mobile_hash is null or mobile_hash <> admin_hash);
alter table mkbk_private.cookbook enable row level security;
revoke all on table mkbk_private.cookbook from public, anon, authenticated;

-- 白名单只取标量。即使今后新增字段，管理员的私有记录、照片、来源链接、收藏、提示词和回收站
-- 也不会随整份对象传入阅读设备。读端按原顺序重新组装各组数组，保留行编号。
create or replace function mkbk_private.fields(obj jsonb, names text[])
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k,v), '{}')
  from jsonb_each(obj) e(k,v)
  where k = any(names) and jsonb_typeof(v) in ('string','boolean','number')
$$;

create or replace function mkbk_private.to_reader(b jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'schema',2,'libraryId',b->>'libraryId','trash','[]'::jsonb,
    'categories',coalesce((
      select jsonb_agg(mkbk_private.fields(c,array['id','name','icon']) order by n)
      from jsonb_array_elements(b->'categories') with ordinality a(c,n)
    ),'[]'),
    'tips',coalesce((
      select jsonb_agg(mkbk_private.fields(t,array['id','title','group','text','source']) order by n)
      from jsonb_array_elements(b->'tips') with ordinality a(t,n)
    ),'[]'),
    'recipes',coalesce((
      select jsonb_agg(mkbk_private.fields(r,array['id','version','createdAt','updatedAt','title','category',
        'minutes','servings','difficulty','cover']) || jsonb_build_object(
          'categoryIds',coalesce((select jsonb_agg(cid order by i)
            from jsonb_array_elements(r->'categoryIds') with ordinality cat(cid,i)
            where jsonb_typeof(cid)='string'),'[]'),
          'favorite',false,'sourceUrl','','records','[]'::jsonb,
          'ingredients',coalesce((
            select jsonb_agg(mkbk_private.fields(x,array['name','amount','rowId']) order by i)
            from jsonb_array_elements(r->'ingredients') with ordinality ing(x,i)
          ),'[]'),
          'steps',coalesce((
            select jsonb_agg(mkbk_private.fields(s,array['text','note','rowId']) || jsonb_build_object(
              'notes',coalesce((
                select jsonb_agg(mkbk_private.fields(note,array['tipId','title','text','source','rowId']) order by j)
                from jsonb_array_elements(s->'notes') with ordinality notes(note,j)
              ),'[]')
            ) order by i)
            from jsonb_array_elements(r->'steps') with ordinality steps(s,i)
          ),'[]')
        ) order by n)
      from jsonb_array_elements(b->'recipes') with ordinality a(r,n)
    ),'[]')
  )
$$;

-- 只接收客户端校验、整理过的完整快照。遗漏的菜谱不得直接从云端消失。
create or replace function mkbk_private.validate_book(b jsonb)
returns boolean language plpgsql stable set search_path = '' as $$
declare
  r jsonb;
begin
  if (jsonb_typeof(b)='object' and b->'schema'='2'::jsonb
      and jsonb_typeof(b->'libraryId')='string' and b->>'libraryId' ~ '^[a-zA-Z0-9_-]{1,100}$'
      and jsonb_typeof(b->'recipes')='array' and jsonb_typeof(b->'trash')='array'
      and jsonb_typeof(b->'tips')='array' and jsonb_typeof(b->'categories')='array'
      and jsonb_typeof(b#>'{promptSettings,templates}')='array'
      and jsonb_typeof(b#>'{promptSettings,activeId}')='string'
      and b - array['schema','libraryId','recipes','categories','tips','promptSettings','trash']='{}'::jsonb) is not true then
    return false;
  end if;
  if jsonb_array_length(b->'categories')>200 or jsonb_array_length(b->'tips')>2000
    or jsonb_array_length(b#>'{promptSettings,templates}') not between 1 and 31
    or not exists (select 1 from jsonb_array_elements(b#>'{promptSettings,templates}') t where t->>'id'='default')
    or not exists (select 1 from jsonb_array_elements(b#>'{promptSettings,templates}') t
                   where t->>'id'=b#>>'{promptSettings,activeId}') then return false; end if;

  if exists (
    select 1 from (
      select 'category' as kind,c as item from jsonb_array_elements(b->'categories') c
      union all select 'tip',t from jsonb_array_elements(b->'tips') t
      union all select 'template',m from jsonb_array_elements(b#>'{promptSettings,templates}') m
    ) attrs group by kind,item->>'id'
    having count(*)<>1 or bool_and(
      jsonb_typeof(item->'id')='string' and item->>'id' ~ '^[a-zA-Z0-9_-]{1,100}$' and
      case kind
        when 'category' then jsonb_typeof(item->'name')='string' and length(item->>'name') between 1 and 30
        when 'tip' then jsonb_typeof(item->'title')='string' and jsonb_typeof(item->'text')='string'
        else jsonb_typeof(item->'name')='string' and jsonb_typeof(item->'body')='string'
      end
    ) is not true
  ) then return false; end if;
  if exists (select 1 from jsonb_array_elements(b->'trash') t
    where (jsonb_typeof(t->'deletedAt')='string' and isfinite((t->>'deletedAt')::timestamptz)
           and jsonb_typeof(t->'index')='number' and (t->>'index')::bigint>=0
           and t->>'id'=t#>>'{recipe,id}') is not true) then return false; end if;
  if exists (select 1 from (select x->>'id' as id from jsonb_array_elements(b->'recipes') x
                union all select y->>'id' from jsonb_array_elements(b->'trash') y) q
                group by id having count(*)>1) then return false; end if;
  for r in select value from jsonb_array_elements(b->'recipes') union all
           select value->'recipe' from jsonb_array_elements(b->'trash') loop
    if (jsonb_typeof(r->'id')='string' and r->>'id' ~ '^[a-zA-Z0-9_-]{1,100}$' and
        jsonb_typeof(r->'title')='string' and length(r->>'title') between 1 and 80 and
        jsonb_typeof(r->'createdAt')='string' and jsonb_typeof(r->'updatedAt')='string' and
        isfinite((r->>'createdAt')::timestamptz) and isfinite((r->>'updatedAt')::timestamptz) and
        jsonb_typeof(r->'version')='number' and (r->>'version')::bigint between 1 and 9007199254740991 and
        jsonb_typeof(r->'minutes')='number' and (r->>'minutes')::int between 1 and 10080 and
        jsonb_typeof(r->'servings')='number' and (r->>'servings')::int between 1 and 999 and
        r->>'difficulty' in ('简单','适中','挑战') and
        jsonb_typeof(r->'favorite')='boolean' and jsonb_typeof(r->'records')='array' and
        jsonb_typeof(r->'categoryIds')='array' and jsonb_typeof(r->'steps')='array' and
        jsonb_typeof(r->'ingredients')='array' and not (r ? 'unmatchedNotes')) is not true then
      return false;
    end if;
    if jsonb_array_length(r->'steps') not between 1 and 100 or
       jsonb_array_length(r->'ingredients') not between 1 and 100 or
       exists (select 1 from jsonb_array_elements(r->'ingredients') i where
         (jsonb_typeof(i->'name')='string' and length(i->>'name') between 1 and 80) is not true) or
       exists (select 1 from jsonb_array_elements(r->'steps') s where
         (jsonb_typeof(s->'text')='string' and length(s->>'text') between 1 and 2000
          and jsonb_typeof(s->'notes')='array' and jsonb_array_length(s->'notes')<=20 and not (s ? 'myNotes')) is not true) or
       exists (select 1 from jsonb_array_elements(r->'steps') s, jsonb_array_elements(s->'notes') n where
         (case when n ? 'tipId' then exists(select 1 from jsonb_array_elements(b->'tips') t where t->>'id'=n->>'tipId')
          else jsonb_typeof(n->'text')='string' and length(n->>'text') between 1 and 2000 end) is not true)
       then return false; end if;
  end loop;
  return true;
exception when data_exception then return false;
end $$;

-- 两位管理员分别修改不同字段时，三方合并可能沿用远端版本。确保内容变化后版本仍然递增。
-- 原回收站条目未到期且未明确清理时，不能仅因手机时钟不同而永久消失。
create or replace function mkbk_private.reconcile(old_book jsonb, incoming jsonb, purges jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with fresh as (
    select r, n from jsonb_array_elements(incoming->'recipes') with ordinality a(r,n)
  ), prior as (
    select value as r from jsonb_array_elements(old_book->'recipes')
    union all select value->'recipe' from jsonb_array_elements(old_book->'trash')
  ), visible as (
    select jsonb_agg(case
      when o.r is not null and (f.r->>'version')::bigint <= (o.r->>'version')::bigint and o.r<>f.r then
        f.r || jsonb_build_object('version',(o.r->>'version')::bigint+1,
          'createdAt',o.r->>'createdAt','updatedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      else f.r end order by f.n) as recipes
    from fresh f left join prior o on f.r->>'id'=o.r->>'id'
  ), retained as (
    select jsonb_agg(t order by n) as trash
    from jsonb_array_elements(old_book->'trash') with ordinality old(t,n)
    where (t->>'deletedAt')::timestamptz > now() - interval '30 days'
      and not purges ? (t->>'id')
      and t->>'id' not in (select r->>'id' from fresh
                           union all select x->>'id' from jsonb_array_elements(incoming->'trash') x)
  )
  select incoming || jsonb_build_object(
    'recipes',coalesce(visible.recipes,'[]'),
    'trash',(incoming->'trash') || coalesce(retained.trash,'[]')
  ) from visible,retained
$$;

-- 旧版的匿名行在并发合并时可能带上 orig_版本_序号。只要其余内容一致，
-- 保留原始身份。已有真实编号的行必须精确匹配。
create or replace function mkbk_private.same_mobile_row(before_row jsonb, next_row jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select before_row=next_row or
    (not before_row ? 'rowId' and jsonb_typeof(next_row->'rowId')='string'
     and next_row->>'rowId' ~ '^orig_[0-9]+_[0-9]+$' and before_row=next_row-'rowId')
$$;

-- 与前端 UTF-16 长度限制一致。拒绝只含空白的正文，防止手机写入网页无法加载的文本。
create or replace function mkbk_private.mobile_text(v jsonb, min_units int, max_units int)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(v)='string' and
    (v#>>'{}')=btrim(v#>>'{}', U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') and
    length(regexp_replace(v#>>'{}', U&'[\+010000-\+10ffff]', 'xx', 'g')) between min_units and max_units
$$;

-- 手机只传公开视图。除分类和批注以外的字段均取自数据库。
-- 版本和更新时间由 reconcile 在内容确实变更时重算。
create or replace function mkbk_private.mobile_recipe(original jsonb, visible jsonb, incoming jsonb, cats jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  fields text[] := array['version','updatedAt','categoryIds','category','steps'];
  ids jsonb := incoming->'categoryIds';
  category_name text;
  item record;
  note jsonb;
  result_steps jsonb := '[]';
  result_notes jsonb;
  old_index int;
  next_index int;
begin
  if visible=incoming then return original; end if;
  if (incoming-fields=visible-fields and jsonb_typeof(ids)='array'
      and jsonb_typeof(incoming->'version')='number' and jsonb_typeof(incoming->'updatedAt')='string'
      and jsonb_typeof(incoming->'steps')='array'
      and jsonb_array_length(incoming->'steps')=jsonb_array_length(visible->'steps')) is not true then
    return null;
  end if;
  if jsonb_array_length(ids)>jsonb_array_length(cats) or
     (select count(distinct k) from jsonb_array_elements(ids) k)<>jsonb_array_length(ids) or
     exists(select 1 from jsonb_array_elements(ids) k where not exists
       (select 1 from jsonb_array_elements(cats) c where c->'id'=k)) then return null; end if;
  select c->>'name' into category_name from jsonb_array_elements(cats) c where c->'id'=ids->0;
  if incoming->'category' is distinct from to_jsonb(coalesce(category_name,'')) then return null; end if;

  for item in select * from rows from (jsonb_array_elements(original->'steps'),
      jsonb_array_elements(visible->'steps'),jsonb_array_elements(incoming->'steps')) a(full_step,pub,changed) loop
    if item.pub=item.changed then
      result_steps := result_steps || jsonb_build_array(item.full_step);
      continue;
    end if;
    if (mkbk_private.same_mobile_row(item.pub-array['notes','note'],item.changed-array['notes','note'])
        and item.changed->'note' in (item.pub->'note','""'::jsonb)
        and jsonb_typeof(item.changed->'notes')='array'
        and jsonb_array_length(item.changed->'notes')<=20) is not true then return null; end if;
    if exists(select n->>'rowId' from jsonb_array_elements(item.changed->'notes') n
              where n ? 'rowId' group by n->>'rowId' having count(*)>1) then return null; end if;
    result_notes := '[]';
    next_index := 0;
    for note in select value from jsonb_array_elements(item.changed->'notes') loop
      select j-1 into old_index from jsonb_array_elements(item.pub->'notes') with ordinality n(val,j)
        where j>next_index and mkbk_private.same_mobile_row(val,note) order by j limit 1;
      if found then
        result_notes := result_notes || jsonb_build_array(item.full_step->'notes'->old_index);
        next_index := old_index+1;
      else
        if (jsonb_typeof(note)='object' and note-array['rowId','text','title','source']='{}'::jsonb
            and jsonb_typeof(note->'rowId')='string' and note->>'rowId' ~ '^[a-zA-Z0-9_-]{1,100}$'
            and note->>'rowId' !~ '^orig_[0-9]+_[0-9]+$'
            and (not note ? 'source' or note->'source'='"personal"'::jsonb)
            and mkbk_private.mobile_text(note->'text',1,2000) and mkbk_private.mobile_text(note->'title',0,80)
            and not exists(select 1 from jsonb_array_elements(item.pub->'notes') n where n->'rowId'=note->'rowId'))
          is not true then return null; end if;
        result_notes := result_notes || jsonb_build_array(note);
      end if;
    end loop;
    result_steps := result_steps || jsonb_build_array(item.full_step ||
      jsonb_build_object('note',item.changed->'note','notes',result_notes));
  end loop;
  return original || jsonb_build_object('categoryIds',ids,'category',coalesce(category_name,''),'steps',result_steps);
end $$;

create or replace function mkbk_private.mobile_book(saved jsonb, incoming jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  visible jsonb := mkbk_private.to_reader(saved);
  recipes jsonb;
begin
  if (incoming-'recipes'=visible-'recipes' and jsonb_typeof(incoming->'recipes')='array'
      and jsonb_array_length(incoming->'recipes')=jsonb_array_length(saved->'recipes')) is not true then
    return null;
  end if;
  select coalesce(jsonb_agg(mkbk_private.mobile_recipe(r,v,f,saved->'categories') order by n),'[]')
    into recipes from rows from (jsonb_array_elements(saved->'recipes'),jsonb_array_elements(visible->'recipes'),
      jsonb_array_elements(incoming->'recipes')) with ordinality q(r,v,f,n);
  if recipes @> '[null]'::jsonb then return null; end if;
  return saved || jsonb_build_object('recipes',recipes);
exception when data_exception then return null;
end $$;

-- 项目只公开一个 RPC。令牌控制连接范围，客户端声明不能扩大设备权限。
create or replace function public.mkbk_sync(p_token text, p_action text, p_payload jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = '' set statement_timeout = '20s' as $$
declare
  state mkbk_private.cookbook%rowtype;
  actor text;
  digest bytea;
  result jsonb;
  attempt uuid;
  next_book jsonb;
  desired_id text;
  modifying boolean;
  mobile boolean;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error','请检查云端连接凭据。','status',401);
  end if;
  digest := sha256(convert_to(p_token,'UTF8'));
  modifying := p_action in ('init','sync');
  -- 在同一行锁内复核口令、版本及库编号。只读请求不等待并发写入。
  if modifying then
    select * into state from mkbk_private.cookbook where singleton and digest in (admin_hash,reader_hash,mobile_hash) for update;
  else
    select * into state from mkbk_private.cookbook where singleton and digest in (admin_hash,reader_hash,mobile_hash);
  end if;
  if not found then return jsonb_build_object('error','云端授权无效或已撤回。','status',401); end if;
  actor := case when state.admin_hash=digest then 'admin' else 'reader' end;
  mobile := coalesce(state.mobile_hash=digest,false);

  if p_action='status' then
    return jsonb_build_object('authorized',true,'role',actor,'empty',state.book is null,
      'mobileChanges',mobile,
      'syncTarget',state.identity_tag,'libraryId',state.library_id,
      'revision',coalesce(state.history[1]::text,''),'syncHead',coalesce(state.history[1]::text,''));
  elsif modifying then
    if actor='reader' then
      if (mobile and p_action='sync' and jsonb_typeof(p_payload)='object'
          and p_payload->'mobileChanges'='true'::jsonb and p_payload->'purgeIds'='[]'::jsonb
          and p_payload-array['mobileChanges','libraryId','revision','attempt','catalog','purgeIds']='{}'::jsonb)
        is not true then return jsonb_build_object('error','请使用新手机连接码同步分类与批注。','status',403); end if;
    elsif p_payload->'mobileChanges'='true'::jsonb then
      return jsonb_build_object('error','请核对当前连接。','status',403);
    end if;
    if p_action='init' and state.book is not null then
      return jsonb_build_object('error','云端已有菜谱本，请先下载核对。','status',409);
    end if;
    if p_action='sync' and state.book is null then
      return jsonb_build_object('error','云端还未初始化。','status',409);
    end if;
    next_book := p_payload->'catalog';
    desired_id := p_payload->>'libraryId';
    if (jsonb_typeof(p_payload)='object' and jsonb_typeof(p_payload->'libraryId')='string' and
        jsonb_typeof(p_payload->'revision')='string' and jsonb_typeof(p_payload->'attempt')='string' and
        p_payload->>'attempt' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' and
        jsonb_typeof(coalesce(p_payload->'purgeIds','[]'))='array') is not true then
      return jsonb_build_object('error','提交信息不完整，请检查云端版本。','status',400);
    end if;
    attempt := (p_payload->>'attempt')::uuid;
    if desired_id is distinct from next_book->>'libraryId' or
       (state.book is not null and state.library_id<>desired_id) then
      return jsonb_build_object('error','菜谱本不一致，已停止提交。','status',409);
    end if;
    if p_payload->>'revision' <> coalesce(state.history[1]::text,'') or attempt=any(state.history) then
      return jsonb_build_object('error','云端版本已变化，请重新同步核对。','status',409);
    end if;
    if octet_length(next_book::text)>33554432 then
      return jsonb_build_object('error','菜谱本已超过云端整本同步上限 32 MiB，请先保留本机备份。','status',413);
    end if;
    if mobile then
      next_book := mkbk_private.mobile_book(state.book,next_book);
      if next_book is null then
        return jsonb_build_object('error','手机只能调整分类和增删批注，请先同步最新内容。','status',403);
      end if;
    end if;
    if not mkbk_private.validate_book(next_book) then
      return jsonb_build_object('error','云端仅接受完整、有效的菜谱本，原内容已保留。','status',400);
    end if;
    if state.book is not null and exists (
        select 1 from jsonb_array_elements(state.book->'recipes') r
        where r->>'id' not in (select x->>'id' from jsonb_array_elements(next_book->'recipes') x
                          union all select y->>'id' from jsonb_array_elements(next_book->'trash') y)
          and not coalesce(p_payload->'purgeIds','[]') ? (r->>'id')
    ) then
      return jsonb_build_object('error','部分菜谱缺少删除记录，已保留云端内容。请核对备份。','status',400);
    end if;
    if state.book is not null and next_book<>state.book then
      next_book := mkbk_private.reconcile(state.book,next_book,coalesce(p_payload->'purgeIds','[]'));
      if octet_length(next_book::text)>33554432 then
        return jsonb_build_object('error','合并后菜谱超过 32 MiB。请先保留备份，再整理图片和回收站。','status',413);
      end if;
      if exists(select 1 from jsonb_array_elements(next_book->'recipes') x where (x->>'version')::bigint>9007199254740991) then
        return jsonb_build_object('error','菜谱版本号超出范围。','status',400);
      end if;
    end if;
    state.history := array_prepend(attempt,state.history[1:511]);
    update mkbk_private.cookbook set previous_book=case when book=next_book then previous_book else book end,
      book=next_book,library_id=desired_id,
      history=state.history,changed_at=clock_timestamp() where singleton;
    state.book := next_book;
  elsif p_action is distinct from 'recipes' then
    return jsonb_build_object('error','不支持此云端操作。','status',400);
  elsif state.book is null then
    return jsonb_build_object('error','请先在网页上发布菜谱。','status',409);
  end if;

  result := case when actor='reader' then mkbk_private.to_reader(state.book) else state.book end;
  return result || jsonb_build_object('role',actor,'syncHistory',state.history,'mobileChanges',mobile,
    'syncTarget',state.identity_tag,'revision',state.history[1]);
end $$;

revoke all on all functions in schema mkbk_private from public, anon, authenticated;
revoke all on function public.mkbk_sync(text,text,jsonb) from public, anon, authenticated;
grant usage on schema public to anon;
grant execute on function public.mkbk_sync(text,text,jsonb) to anon;
notify pgrst, 'reload schema';
commit;

-- 初装生成两份独立的随机凭据。升级仅补发手机密钥，不扩大原只读凭据的权限。
-- reader_hash 在 1.7 升级后保留旧摘要，主动重置手机密钥时一并撤销。
with generated as materialized (
  select replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') as admin_token,
         replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') as reader_token,
         replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') as identity_tag
), created as (
  insert into mkbk_private.cookbook(admin_hash,reader_hash,mobile_hash,identity_tag)
  select sha256(convert_to(admin_token,'UTF8')),sha256(convert_to(reader_token,'UTF8')),
         sha256(convert_to(reader_token,'UTF8')),identity_tag
  from generated on conflict (singleton) do nothing returning singleton
), upgraded as (
  update mkbk_private.cookbook set mobile_hash=sha256(convert_to(generated.reader_token,'UTF8'))
  from generated where singleton and mobile_hash is null returning singleton
)
select case when exists(select 1 from created) then admin_token end as admin_token,
       case when exists(select 1 from created) or exists(select 1 from upgraded) then reader_token end as reader_token,
       case when exists(select 1 from created) then '保存网页密钥和手机密钥，切勿分享网页密钥。'
            when exists(select 1 from upgraded) then '已升级。原连接保持只读，请保存新手机密钥，在网页生成手机连接码。'
            else '保留原菜谱和密钥。忘记密钥时请运行相应轮换脚本。' end as message
from generated;
