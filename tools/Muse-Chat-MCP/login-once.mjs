import {driver} from './muse-driver.mjs';
try { const result=await driver.login(900000); console.log(JSON.stringify(result)); } catch(e) {console.error(e.message); process.exitCode=1;} finally {await driver.close();}
