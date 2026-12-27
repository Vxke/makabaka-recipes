-- 仅在需要撤回所有管理员的旧凭据时，在当前菜谱项目的 Supabase SQL Editor 单独执行。
-- 只改变管理员凭据，不删除菜谱或个人资料。请在下方结果表妥善保存新令牌。
with generated as materialized (
  select replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') as token
), changed as (
  update mkbk_private.cookbook set admin_hash=sha256(convert_to(generated.token,'UTF8'))
  from generated where singleton returning singleton
)
select token as admin_token from generated where exists(select 1 from changed);

