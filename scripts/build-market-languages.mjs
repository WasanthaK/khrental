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
// Retired Malay URLs get the same no-script sign-in page as English bookmarks.
const retired=path.join(root,'bn');
for (const file of fs.readdirSync(retired,{recursive:true})) {
  if (path.basename(file)!=='index.html'||file.split(path.sep)[0]==='ms') {continue;}
  const target=path.join(retired,'ms',file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.join(retired,file),target);
}
console.log('Built '+pages+' public pages in Sinhala and Tamil.');
