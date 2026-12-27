// Optional real Chromium check. Requires the repository's Puppeteer dependency and browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import process from 'node:process';
import puppeteer from 'puppeteer';

const dir=mkdtempSync(join(tmpdir(),'lk-browser-'));
const file=join(dir,'practice.html');
let browser;
try {
  execFileSync(process.execPath,['scripts/build-broker-walkthrough.mjs',file]);
  browser=await puppeteer.launch({headless:true});
  for (const [language,width,route] of [['en',1280,'simple'],['si',360,'notary']]) {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',req=>{if (/^https?:/i.test(req.url())) {errors.push('Unexpected network request');}});
    await page.setOfflineMode(true);
    await page.setViewport({width,height:800});
    await page.goto(pathToFileURL(file).href);
    if (language==='si') {await page.click('#lang');}
    await page.waitForSelector('html[lang="'+language+'"] [data-action="invite"]');
    const fit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    for (const key of ['invite','acceptWork','prepareAdvert','approveAdvert','publish','bookVisit',
      'inviteApplicant','apply','recommend','issue','counter','relay','issue','acceptOffer','removeAdverts',
      'prepareDraft','shareDraft','approveDraft','scheduleSigning','sign','sign',
      ...(route==='notary'?['returnCopy','missingPage','returnCopy','acceptCopy']:[]),
      'provideSlips','checkDeposit','checkRent','giveKeys','confirmKeys','confirmKeys']) {
      if (await page.$eval('#next',b=>!b.hidden)) {await page.click('#next');}
      const button='[data-action="'+key+'"]';
      await page.waitForSelector(button,{visible:true,timeout:3500});
      await fit();
      await page.click(button);
      if (key==='counter') {await page.type('input[name="rent"]','48000');}
      if (key==='prepareDraft') {
        await page.select('select[name="route"]',route);
        await page.type('input[name="limit"]','2500');
      }
      for (const check of await page.$$('form input[type="checkbox"]')) {await check.click();}
      await fit();
      await page.click('form button[type="submit"]');
      await page.waitForSelector('form',{hidden:true,timeout:3500});
    }
    assert.ok(await page.$eval('#screen',el=>el.textContent.includes('45')));
    await fit();assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser?.close();
  rmSync(dir,{recursive:true,force:true});
}
