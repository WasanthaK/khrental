import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMarketLanguages } from './market-languages/build.mjs';

const root=fileURLToPath(new URL('../marketing/',import.meta.url));
const catalog=JSON.parse(fs.readFileSync(new URL('./rental-guide-content.json',import.meta.url),'utf8'));
let pages=0;
buildMarketLanguages(root,catalog,(file,html)=>{
  const target=path.join(root,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,html);
  pages++;
});
console.log('Built '+pages+' public pages in Sinhala, Tamil and Malay.');
