-- 升级至 1.8 后方可执行。立即撤销此前所有手机连接码和 1.7 只读订阅码。
-- 不删除菜谱、不改变网页密钥。请妥善保存新手机密钥，回到网页生成新连接码。
with generated as materialized (
  select replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') as token
), changed as (
  update mkbk_private.cookbook set reader_hash=sha256(convert_to(generated.token,'UTF8')),
    mobile_hash=sha256(convert_to(generated.token,'UTF8'))
  from generated where singleton returning singleton
)
select token as reader_token from generated where exists(select 1 from changed);

