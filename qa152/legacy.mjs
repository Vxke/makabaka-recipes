import {lab,legacy} from './lab.mjs'
import fs from 'node:fs'
const {p,url,code,stop,act,yes,shot,idle,api,state}=await lab({examples:[]})
const seed=legacy()
const summary={}
try{
 await p.route('**/__offline/recipes',r=>r.fulfill({json:seed,status:200}))
 await p.goto(url)
 await p.waitForSelector('.tile')
 await idle()
 await act('sync-center')
 await act('sync-pair')
 await p.fill('#confirm [name=code]',code);await yes();await idle()
 summary.seed=await state()
 summary.computerBefore=(await api('recipes')).recipes.length
 await shot('legacy-before')
 await act('sync-merge');await yes();await idle()
 await p.waitForTimeout(1600);await idle()
 summary.after=await state()
 summary.computerAfter=(await api('recipes')).recipes.length
 await shot('legacy-after')
 await p.reload();await p.waitForTimeout(450);await idle()
 summary.reopened=await state()
 if(summary.after.n!==8||summary.computerAfter!==8||summary.reopened.n!==8)throw Error('Migration lost data')
 console.log(summary);fs.writeFileSync('legacy.json',JSON.stringify(summary,null,2))
}catch(e){process.exitCode=1;console.log(e.message);await shot('legacy-error')}finally{await stop()}
