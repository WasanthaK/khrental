/**
 * Disposable SQL Server proof for the NEW public listing projection.
 * Uses its exact migration file and exact exported production SELECT/WHERE predicates.
 * Does not read production credentials, connect to Azure, or enable any release flags.
 */
import assert from 'node:assert/strict';
import {buildPropertyDeleteSql} from '../src/api/platform/router.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import sql from 'mssql';
import {listEligible,LISTING_PAGE_SIZE,PRIVATE_LISTING_PREVIEW_SQL,PUBLIC_LISTING_SELECT_SQL,PUBLIC_LISTING_ELIGIBILITY_SQL} from '../src/api/publicListings/store.js';
import {consumeReadBudget,PHOTO_LIMIT,DETAIL_LIMIT} from '../src/api/publicListings/rateLimit.js';
import {toPublicDTO} from '../src/api/publicListings/contract.js';
import {listReadyPublicMedia,PUBLIC_MEDIA_ELIGIBILITY_SQL,PUBLIC_MEDIA_DETAIL_SQL} from '../src/api/publicListings/media.js';
import {PROPERTY_COUNTRIES} from '../src/utils/constants.js';
import {REVIEW_SOURCE_SQL,REVIEW_LOCKED_SQL} from '../src/api/publicListings/review.js';
import {ADMIN_PHOTOS_SQL} from '../src/api/publicListings/adminPhotos.js';

const image=process.env.MSSQL_TEST_IMAGE||'mcr.microsoft.com/mssql/server:2022-latest';
const migration=fs.readFileSync(path.resolve('migrations/20261026_01_public_listing_preferences.sql'),'utf8');
const container='quixo-public-listing-test-'+process.pid+'-'+crypto.randomBytes(3).toString('hex');
const password='SqlCheck!'+crypto.randomBytes(16).toString('base64url')+'Aa9';
const db='quixo_public_'+crypto.randomBytes(6).toString('hex');
const A='11111111-1111-4111-8111-111111111111';
const B='22222222-2222-4222-8222-222222222222';
const id=n=>'33333333-3333-4333-8333-'+n.toString(16).padStart(12,'0');
const unitId=n=>'44444444-4444-4444-8444-'+n.toString(16).padStart(12,'0');
const agreementId=n=>'55555555-5555-4555-8555-'+n.toString(16).padStart(12,'0');
const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:35000}).trim();
const delay=ms=>new Promise(done=>setTimeout(done,ms));
const connect=async(dbname='master',port)=>new sql.ConnectionPool({
  server:'127.0.0.1',port,user:'sa',password,database:dbname,
  connectionTimeout:5000,requestTimeout:30000,
  options:{encrypt:false,trustServerCertificate:true},pool:{min:0,max:5}
}).connect();
let pool,master,port,created=false;
const withInputs=(values={})=>{const req=pool.request();for(const [k,v] of Object.entries(values)){req.input(k,v);}return req;};
const query=(statement,inputs={})=>withInputs(inputs).query(statement);
const rows=async(country)=>(
  await query(`SELECT TOP(50) ${PUBLIC_LISTING_SELECT_SQL}
    ${PUBLIC_LISTING_ELIGIBILITY_SQL}
    AND pref.country_code=@country ORDER BY p.createdat DESC,p.id DESC`,{country})
).recordset.map(toPublicDTO).filter(Boolean);
const assertVisible=async(expectedLK,expectedBN)=>{
  const lk=await rows('LK'),bn=await rows('BN');
  assert.deepEqual(lk.map(x=>x.id.toLowerCase()).sort(),expectedLK.sort(),'Sri Lanka eligibility');
  assert.deepEqual(bn.map(x=>x.id.toLowerCase()).sort(),expectedBN.sort(),'Brunei eligibility');
  assert.ok(lk.every(x=>x.country==='LK'&&x.currency==='LKR'));
  assert.ok(bn.every(x=>x.country==='BN'&&x.currency==='BND'));
  for(const r of [...lk,...bn]){
    assert.deepEqual(Object.keys(r),['id','country','category','title','location','monthlyRent','currency','images']);
    assert.deepEqual(r.images,[]);
    assert.ok(!JSON.stringify(r).includes('SECRET BANK'));
  }
};
try{
  docker(['run','-d','--name',container,'-e','ACCEPT_EULA=Y','-e','MSSQL_PID=Developer',
    '-e','MSSQL_SA_PASSWORD='+password,'-p','127.0.0.1::1433',image]);
  created=true;
  const portLine=docker(['port',container,'1433/tcp']);
  const matched=portLine.match(/:(\d+)$/);
  assert.ok(matched,'SQL Server published port');
  port=Number(matched[1]);
  let lastError;
  for(let tryNum=0;tryNum<50;tryNum++){
    try{master=await connect('master',port);break;}catch(e){lastError=e;await delay(1500);}
  }
  assert.ok(master,'Disposable SQL Server failed: '+lastError?.message);
  await master.request().batch(`CREATE DATABASE [${db}]`);
  await master.close();master=undefined;
  pool=await connect(db,port);
  // Minimal exact-column core schema matches 20260913_00_create_fresh_mssql_schema.sql.
  // This avoids applying unrelated live billing/identity schema to a disposable test.
  await pool.request().batch(`
    CREATE TABLE dbo.tenants (
      id UNIQUEIDENTIFIER PRIMARY KEY, status NVARCHAR(50) NOT NULL DEFAULT N'active'
    );
    CREATE TABLE dbo.properties (
      id UNIQUEIDENTIFIER PRIMARY KEY,tenant_id UNIQUEIDENTIFIER NOT NULL,
      status NVARCHAR(50) NOT NULL DEFAULT N'available',
      propertytype NVARCHAR(100) NULL,rentalvalues NVARCHAR(MAX) NULL,images NVARCHAR(MAX) NULL,
      createdat DATETIMEOFFSET NOT NULL DEFAULT SYSUTCDATETIME(),
      bank_account_number NVARCHAR(255) NULL,
      FOREIGN KEY(tenant_id) REFERENCES dbo.tenants(id)
    );
    CREATE TABLE dbo.app_users (
      id UNIQUEIDENTIFIER PRIMARY KEY,status NVARCHAR(50) NOT NULL DEFAULT N'active'
    );
    CREATE TABLE dbo.tenant_memberships (
      id UNIQUEIDENTIFIER PRIMARY KEY,tenant_id UNIQUEIDENTIFIER NOT NULL,
      app_user_id UNIQUEIDENTIFIER NOT NULL,role NVARCHAR(50) NOT NULL,
      status NVARCHAR(50) NOT NULL DEFAULT N'active'
    );
    CREATE TABLE dbo.property_units (
      id UNIQUEIDENTIFIER PRIMARY KEY,tenant_id UNIQUEIDENTIFIER NOT NULL,
      propertyid UNIQUEIDENTIFIER NOT NULL,
      status NVARCHAR(50) NOT NULL DEFAULT N'available',
      FOREIGN KEY(tenant_id) REFERENCES dbo.tenants(id),
      FOREIGN KEY(propertyid) REFERENCES dbo.properties(id)
    );
    CREATE TABLE dbo.agreements (
      id UNIQUEIDENTIFIER PRIMARY KEY,tenant_id UNIQUEIDENTIFIER NOT NULL,
      propertyid UNIQUEIDENTIFIER NOT NULL, unitid UNIQUEIDENTIFIER NULL,
      status NVARCHAR(50) NOT NULL DEFAULT N'draft'
    );
  `);
  // A preexisting tenant/property is backfilled without guessing its country.
  await pool.request().query(`INSERT INTO dbo.tenants(id,status)
    VALUES ('${A}',N'active');`);
  await pool.request().query(`INSERT INTO dbo.properties(id,tenant_id,status,propertytype,rentalvalues)
    VALUES ('${id(9)}','${A}',N'available',N'house',N'{"rent":2300}');`);
  await assert.rejects(pool.request().batch(migration),/Apply governed property ISO country migration/);
  assert.equal((await query("SELECT OBJECT_ID('dbo.public_listing_preferences','U') AS id")).recordset[0].id,null);
  const countryMigration=fs.readFileSync(path.resolve('migrations/20261026_02_property_iso_country.sql'),'utf8');
  await pool.request().batch(countryMigration);
  await pool.request().batch(migration);
  await pool.request().batch(migration);
  const schema=await query(`
    SELECT
      CASE WHEN OBJECT_ID('dbo.public_listing_preferences','U') IS NULL THEN 0 ELSE 1 END AS pref,
      CASE WHEN OBJECT_ID('dbo.public_listing_read_buckets','U') IS NULL THEN 0 ELSE 1 END AS bucket,
      CASE WHEN OBJECT_ID('dbo.trg_public_listing_preferences_property_insert','TR') IS NULL THEN 0 ELSE 1 END AS trigger_exists,
      CASE WHEN COL_LENGTH('dbo.public_listing_preferences','public_headline') IS NULL THEN 0 ELSE 1 END AS public_title,
      CASE WHEN OBJECT_ID('dbo.public_listing_media','U') IS NULL THEN 0 ELSE 1 END AS public_media,
      CASE WHEN OBJECT_ID('dbo.trg_public_listing_media_source_changed','TR') IS NULL THEN 0 ELSE 1 END AS source_change_trigger
  `);
  const m=schema.recordset[0];
  for(const [k,v] of Object.entries(m)){assert.equal(v,1,'SQL migration component '+k);}
  // A burst of photos cannot take the last detail or enquiry reads. Re-seed
  // if the SQL Server minute ticks over between the seed and the first check.
  const consume=limit=>consumeReadBudget('DETAIL',limit,async()=>pool);
  const seed=hits=>query(`DELETE FROM dbo.public_listing_read_buckets WHERE bucket='DETAIL';
    INSERT dbo.public_listing_read_buckets(bucket,window_start,hits) VALUES
      ('DETAIL',DATEADD(MINUTE,DATEDIFF(MINUTE,0,SYSUTCDATETIME()),0),@count)`,{count:hits});
  const limited=async limit=>{
    await seed(limit);
    if(await consume(limit)){await seed(limit);assert.equal(await consume(limit),false);}
  };
  assert.equal(DETAIL_LIMIT-PHOTO_LIMIT,30);
  await limited(PHOTO_LIMIT);
  assert.equal(await consume(undefined),true);
  assert.equal(await consume(undefined),true);
  await limited(DETAIL_LIMIT);
  await query("UPDATE dbo.public_listing_read_buckets SET window_start=DATEADD(MINUTE,-1,window_start) WHERE bucket='DETAIL'");
  assert.equal(await consume(PHOTO_LIMIT),true);
  console.log('Photo limit, reserved detail and enquiry reads, and minute recovery passed');
  // Rows registered after migration must get the default preference automatically.
  await query('INSERT INTO dbo.tenants(id,status) VALUES (@b,N\'active\')',{b:B});
  const property=async(n,tenant,status='available',type='house')=>query(`
    INSERT INTO dbo.properties(id,tenant_id,status,propertytype,rentalvalues,bank_account_number,country_code)
    VALUES(@pid,@tenant,@status,@type,N'{"rent":2300}',N'SECRET BANK',@country)`,
    {pid:id(n),tenant,status,type,country:n===2?'BN':'LK'});
  await property(1,A); // LK, displayed
  await property(2,B); // BN, displayed
  await property(3,A,'reserved'); // filtered
  await property(4,A); // opted out
  await property(5,A); // valid unsupported market -> filtered
  await query("UPDATE dbo.properties SET country_code='AU' WHERE id=@pid",{pid:id(5)});
  await property(6,A,'rented'); // fully rented -> filtered
  await property(7,A,'rented','apartment'); // one free unit -> displayed
  await property(8,B); // LK in different tenant -> displayed via public only
  const count=(await query('SELECT COUNT(*) AS c FROM dbo.public_listing_preferences')).recordset[0].c;
  assert.equal(count,9,'one legacy backfill plus eight new trigger rows without manual publishing');
  const legacy=(await query('SELECT country_code,opted_out FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:id(9)})).recordset;
  assert.equal(legacy.length,1,'legacy property should receive an idempotent preference record');
  assert.equal(legacy[0].country_code,null,'legacy country must not be guessed from a private address');
  assert.equal(legacy[0].opted_out,false,'legacy properties are not silently opted out');
  const setCountry=async(n,country)=>query(`
    UPDATE dbo.properties SET country_code=@country WHERE id=@pid;
    UPDATE dbo.public_listing_preferences SET location_label=N'General district' WHERE property_id=@pid`,{pid:id(n),country});
  for(const n of [1,3,4,6,7,8]){await setCountry(n,'LK');}
  await setCountry(2,'BN');
  await query('UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE property_id=@pid',{pid:id(4)});
  await query('INSERT dbo.property_units(id,tenant_id,propertyid,status) VALUES (@u1,@tenant,@property,N\'occupied\'),(@u2,@tenant,@property,N\'available\')',
    {u1:unitId(1),u2:unitId(2),tenant:A,property:id(7)});
  const publicIds=Object.fromEntries((await query('SELECT CONVERT(VARCHAR(36),property_id) AS pid,CONVERT(VARCHAR(36),public_id) AS publicid FROM dbo.public_listing_preferences')).recordset.map(x=>[x.pid.toLowerCase(),x.publicid.toLowerCase()]));
  const publicOf=n=>publicIds[id(n)];
  // Execute the exact private preview SQL against real two-tenant inventory.
  const preview=async(tenantId,n)=>(await query(PRIVATE_LISTING_PREVIEW_SQL,{tenantId,propertyId:id(n)})).recordset;
  assert.equal((await preview(A,1))[0].public_id.toLowerCase(),publicOf(1));
  assert.equal((await preview(B,1)).length,0,'foreign tenant cannot preview source property');
  assert.equal((await preview(A,8)).length,0,'publicly eligible foreign property stays private to its owner preview');
  for(const n of [3,4,5,6,9,99]){assert.equal((await preview(A,n)).length,0,'ineligible/missing property '+n);}
  assert.equal((await preview(A,7)).length,1,'partially available building retains existing unit policy');

  // Public derivative manifest starts empty even though properties and source images exist.
  const initial=(await query('SELECT COUNT(*) AS count FROM dbo.public_listing_media')).recordset[0].count;
  assert.equal(initial,0,'migration never copies a private property image into public storage');
  const safeMediaId='66666666-6666-4666-8666-666666666666';
  await query(`
    INSERT INTO dbo.public_listing_media(media_id,listing_public_id,display_order,alt_text,
      source_sha256,derivative_sha256,processor_version,image_bytes,media_status)
    VALUES(@mediaId,@listingId,0,N'Illustrative living area',
      @hash,@hash,N'review-only-test',128,N'withheld')`,
    {mediaId:safeMediaId,listingId:publicOf(1),hash:'f'.repeat(64)});
  const mediaVisible=async country=>(await query(`
    SELECT m.media_id,m.listing_public_id
    ${PUBLIC_MEDIA_ELIGIBILITY_SQL}
    AND pref.country_code=@country AND m.media_status=N'ready'
    AND m.rights_confirmed=1 AND m.privacy_reviewed=1`,{country})).recordset;
  assert.equal((await mediaVisible('LK')).length,0,'not ready/rights/privacy verified defaults hidden');
  await query(`
    UPDATE dbo.public_listing_media SET media_status=N'ready',rights_confirmed=1,privacy_reviewed=1
    WHERE media_id=@mediaId`,{mediaId:safeMediaId});
  assert.equal((await mediaVisible('LK')).length,1,'only verified processed derivative is image-eligible');
  const detail=async country=>(await query(PUBLIC_MEDIA_DETAIL_SQL,{
    listingId:publicOf(1),mediaId:safeMediaId,country})).recordset;
  assert.equal((await detail('LK')).length,1,'actual production media-detail SQL returns an eligible derivative');
  assert.equal((await detail('BN')).length,0,'actual production media-detail SQL rejects the wrong country');
  assert.equal((await mediaVisible('BN')).length,0,'wrong market never serves image');
  await query('UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE property_id=@property',{property:id(1)});
  assert.equal((await mediaVisible('LK')).length,0,'opt-out immediately revokes derivative');
  assert.equal((await detail('LK')).length,0,'exact media-detail query also honors opt-out');
  await query('UPDATE dbo.public_listing_preferences SET opted_out=0 WHERE property_id=@property',{property:id(1)});
  await query("UPDATE dbo.properties SET status=N'reserved' WHERE id=@property",{property:id(1)});
  assert.equal((await mediaVisible('LK')).length,0,'reserved property derivative hidden');
  assert.equal((await detail('LK')).length,0,'exact media-detail query denies reserved properties');
  await query("UPDATE dbo.properties SET status=N'available' WHERE id=@property",{property:id(1)});
  assert.equal((await mediaVisible('LK')).length,1,'returning to available recovers eligible derivative');
  await query("UPDATE dbo.properties SET images=N'[{\\\"image_url\\\":\\\"removed\\\"}]' WHERE id=@property",{property:id(1)});
  const withdrawn=(await query('SELECT media_status,withdrawn_at FROM dbo.public_listing_media WHERE media_id=@mediaId',{mediaId:safeMediaId})).recordset[0];
  assert.equal(withdrawn.media_status,'withdrawn','changed source photo triggers hard withdrawal');
  assert.ok(withdrawn.withdrawn_at,'withdrawal time recorded');
  assert.equal((await mediaVisible('LK')).length,0,'old image cannot reappear without reconversion');
  assert.equal((await detail('LK')).length,0,'exact media-detail query denies source-changed derivatives');
  // The exact rights/privacy review table is append-only audit evidence. A staged
  // derivative does not become public merely because a listing is available.
  const reviewMedia='77777777-7777-4777-8777-777777777777';
  // Withdrawn media can be superseded without leaking old URLs or violating slot uniqueness.
  await query(`INSERT INTO dbo.public_listing_media(media_id,listing_public_id,display_order,alt_text,
      source_sha256,derivative_sha256,processor_version,image_bytes)
    VALUES (@mediaId,@listingId,0,N'New source photo',@hash,@hash,N'sharp-webp-v1',256)`,
    {mediaId:'77777777-7777-4777-8777-777777777777',listingId:publicOf(1),hash:'a'.repeat(64)});
  assert.equal((await detail('LK')).length,0,'newly prepared derivative is withheld by default');
  // Execute the exact runtime photo-review source and locked authorization SQL
  // against two actual fixture tenants, including cross-tenant and revoked access.
  const reviewer='88888888-8888-4888-8888-888888888888';
  const reviewerMember='99999999-9999-4999-8999-999999999999';
  await query("INSERT INTO dbo.app_users(id,status) VALUES(@id,N'active')",{id:reviewer});
  await query(`INSERT INTO dbo.tenant_memberships(id,tenant_id,app_user_id,role,status)
    VALUES(@membershipId,@tenantId,@actorId,N'admin',N'active')`,
    {membershipId:reviewerMember,tenantId:A,actorId:reviewer});
  const reviewLookup={tenantId:A,propertyId:id(1),actorId:reviewer,mediaId:reviewMedia};
  const selected=(await query(REVIEW_SOURCE_SQL,reviewLookup)).recordset;
  assert.equal(selected.length,1,'admin may inspect a review record for own property');
  assert.equal(String(selected[0].mediaStatus).toLowerCase(),'withheld');
  const manifest=(await query(ADMIN_PHOTOS_SQL,reviewLookup)).recordset;
  assert.equal(manifest.length,1,'admin photo manifest includes current withheld derivative');
  assert.equal(String(manifest[0].mediaId).toLowerCase(),reviewMedia);
  assert.equal((await query(ADMIN_PHOTOS_SQL,{...reviewLookup,tenantId:B})).recordset.length,0);
  assert.equal((await query(ADMIN_PHOTOS_SQL,{...reviewLookup,actorId:B})).recordset.length,0);
  assert.equal((await query(REVIEW_LOCKED_SQL,reviewLookup)).recordset.length,1,
    'transaction-locked review source query is valid SQL');
  assert.equal((await query(REVIEW_SOURCE_SQL,{...reviewLookup,tenantId:B})).recordset.length,0,
    'foreign tenant never gains access to photo review');
  assert.equal((await query(REVIEW_SOURCE_SQL,{...reviewLookup,actorId:B})).recordset.length,0,
    'a foreign or unrecognized actor never gains access to photo review');
  await query("UPDATE dbo.tenant_memberships SET status=N'inactive' WHERE id=@id",{id:reviewerMember});
  assert.equal((await query(ADMIN_PHOTOS_SQL,reviewLookup)).recordset.length,0,'revoked admin cannot list private photo reviews');
  assert.equal((await query(REVIEW_SOURCE_SQL,reviewLookup)).recordset.length,0,
    'revoked admin membership immediately denies photo review');
  await query("UPDATE dbo.tenant_memberships SET status=N'active' WHERE id=@id",{id:reviewerMember});
  assert.equal((await query(REVIEW_SOURCE_SQL,reviewLookup)).recordset.length,1,
    'reinstated active administrator may review again');

  const approvals=await query(`
    UPDATE dbo.public_listing_media SET rights_confirmed=1,privacy_reviewed=1,media_status=N'ready'
      OUTPUT INSERTED.media_id
    WHERE media_id=@mediaId AND listing_public_id=@listingId AND media_status=N'withheld'`,
    {mediaId:reviewMedia,listingId:publicOf(1)});
  assert.equal(approvals.rowsAffected[0],1);
  await query(`
    INSERT INTO dbo.public_listing_media_reviews
      (media_id,listing_public_id,actor_user_id,decision,rights_attested,privacy_attested,derivative_sha256)
    VALUES (@mediaId,@listingId,@actorId,N'approved',1,1,@hash)`,
    {mediaId:reviewMedia,listingId:publicOf(1),actorId:A,hash:'a'.repeat(64)});
  const reviewRow=(await query(`
    SELECT decision,rights_attested,privacy_attested FROM dbo.public_listing_media_reviews
    WHERE media_id=@mediaId`,{mediaId:reviewMedia})).recordset[0];
  assert.equal(reviewRow.decision,'approved');
  assert.equal(reviewRow.rights_attested,true);
  assert.equal(reviewRow.privacy_attested,true);
  await assert.rejects(query(`
    INSERT INTO dbo.public_listing_media_reviews
      (media_id,listing_public_id,actor_user_id,decision,rights_attested,privacy_attested,derivative_sha256)
    VALUES (@mediaId,@listingId,@actorId,N'approved',0,1,@hash)`,
    {mediaId:reviewMedia,listingId:publicOf(1),actorId:A,hash:'a'.repeat(64)}),
    'database must reject an unconfirmed photo-rights approval');
  assert.equal((await detail('LK')).length,0,'old image identifier remains withdrawn');
  // A new media identifier can be reviewed for the same image position.
  const newDetail=(await query(`
    SELECT TOP 1 m.media_status AS status
    ${PUBLIC_MEDIA_ELIGIBILITY_SQL}
    AND m.media_id=@mediaId AND pref.country_code=N'LK'
      AND m.media_status=N'ready' AND m.rights_confirmed=1 AND m.privacy_reviewed=1`,
    {mediaId:reviewMedia})).recordset;
  assert.equal(newDetail.length,1,'approved replacement derivative becomes eligible');
  await query(`
    UPDATE dbo.public_listing_media SET media_status=N'withdrawn',withdrawn_at=SYSUTCDATETIME()
    WHERE media_id=@mediaId`,{mediaId:reviewMedia});
  await query(`
    INSERT INTO dbo.public_listing_media_reviews
      (media_id,listing_public_id,actor_user_id,decision,rights_attested,privacy_attested,derivative_sha256)
    VALUES (@mediaId,@listingId,@actorId,N'withdrawn',0,0,@hash)`,
    {mediaId:reviewMedia,listingId:publicOf(1),actorId:A,hash:'a'.repeat(64)});
  const decisions=(await query(`
    SELECT decision FROM dbo.public_listing_media_reviews WHERE media_id=@mediaId
    ORDER BY decided_at,review_id`,{mediaId:reviewMedia})).recordset.map(x=>x.decision);
  assert.deepEqual(decisions.sort(),['approved','withdrawn']);
  assert.equal((await query(`
    SELECT COUNT(*) AS count
    ${PUBLIC_MEDIA_ELIGIBILITY_SQL}
    AND m.media_id=@mediaId AND m.media_status=N'ready'`,
    {mediaId:reviewMedia})).recordset[0].count,0,'withdrawn reviewed media must not be eligible');


  await assertVisible([publicOf(1),publicOf(7),publicOf(8)],[publicOf(2)]);
  // A whole-property active lease immediately suppresses an otherwise "available" row.
  await query("INSERT INTO dbo.agreements(id,tenant_id,propertyid,unitid,status) VALUES(@aid,@t,@p,NULL,N'active')",
    {aid:agreementId(1),t:A,p:id(1)});
  await assertVisible([publicOf(7),publicOf(8)],[publicOf(2)]);
  // A newly active unit lease suppresses that unit, not another eligible independent unit.
  await query("INSERT INTO dbo.agreements(id,tenant_id,propertyid,unitid,status) VALUES(@aid,@t,@p,@unit,N'active')",
    {aid:agreementId(2),t:A,p:id(7),unit:unitId(2)});
  await assertVisible([publicOf(8)],[publicOf(2)]);
  // Unrenting/resolving the agreement restores visibility without a publish step.
  await query("UPDATE dbo.agreements SET status=N'ended' WHERE id IN(@a,@b)",{a:agreementId(1),b:agreementId(2)});
  await assertVisible([publicOf(1),publicOf(7),publicOf(8)],[publicOf(2)]);
  // An opt-out stays hidden even after a rented -> available transition.
  await query("UPDATE dbo.properties SET status=N'rented' WHERE id=@pid",{pid:id(4)});
  await query("UPDATE dbo.properties SET status=N'available' WHERE id=@pid",{pid:id(4)});
  await assertVisible([publicOf(1),publicOf(7),publicOf(8)],[publicOf(2)]);
  await query("UPDATE dbo.public_listing_preferences SET opted_out=0 WHERE property_id=@pid",{pid:id(4)});
  await assertVisible([publicOf(1),publicOf(4),publicOf(7),publicOf(8)],[publicOf(2)]);
  // A tenant cannot update another tenant's opt-out through its scoped WHERE.
  const cross=await query("UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE property_id=@pid AND tenant_id=@tenant",{pid:id(1),tenant:B});
  assert.equal(cross.rowsAffected[0],0,'foreign tenant cannot change source property');
  await assertVisible([publicOf(1),publicOf(4),publicOf(7),publicOf(8)],[publicOf(2)]);
  // Every ISO country is supported by the property model, but only LK/BN are public markets.
  const dbCountries=(await query('SELECT code FROM dbo.iso_property_countries')).recordset.map(r=>r.code).sort();
  assert.deepEqual(dbCountries,PROPERTY_COUNTRIES.map(c=>c.code).sort());
  await assert.rejects(query("INSERT dbo.properties(id,tenant_id,status) VALUES(@id,@tenant,N'available')",{id:id(10),tenant:A}));
  assert.equal((await query('SELECT COUNT(*) AS n FROM dbo.properties WHERE id=@id',{id:id(10)})).recordset[0].n,0);
  await assert.rejects(query("UPDATE dbo.properties SET country_code='XX' WHERE id=@pid",{pid:id(1)}));
  await assert.rejects(query("UPDATE dbo.properties SET country_code='lk' WHERE id=@pid",{pid:id(1)}));
  await assert.rejects(query("UPDATE dbo.properties SET country_code=NULL WHERE id=@pid",{pid:id(1)}));
  // Trigger-compatible OUTPUT INTO matches the property mutation API's SQL pattern.
  const changed=await query(`DECLARE @changed TABLE(id UNIQUEIDENTIFIER);
    UPDATE dbo.properties SET country_code='BN' OUTPUT INSERTED.id INTO @changed WHERE id=@pid;
    SELECT p.country_code FROM dbo.properties p JOIN @changed c ON c.id=p.id;`,{pid:id(1)});
  assert.equal(changed.recordset[0].country_code,'BN');
  assert.equal((await query('SELECT country_code FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:id(1)})).recordset[0].country_code,'BN');
  await assertVisible([publicOf(4),publicOf(7),publicOf(8)],[publicOf(1),publicOf(2)]);
  await query("UPDATE dbo.properties SET country_code='LK' WHERE id=@pid",{pid:id(1)});
  const createdProperty=await query(`DECLARE @changed TABLE(id UNIQUEIDENTIFIER);
    INSERT dbo.properties(id,tenant_id,status,country_code)
      OUTPUT INSERTED.id INTO @changed VALUES(@id,@tenant,N'available','AU');
    SELECT p.country_code FROM dbo.properties p JOIN @changed c ON c.id=p.id;`,{id:id(11),tenant:A});
  assert.equal(createdProperty.recordset[0].country_code,'AU');
  assert.equal((await query('SELECT country_code FROM dbo.public_listing_preferences WHERE property_id=@id',{id:id(11)})).recordset[0].country_code,null);
  // An inconsistent/stale preference must never override property country.
  await query("UPDATE dbo.public_listing_preferences SET country_code='BN' WHERE property_id=@pid",{pid:id(1)});
  await assertVisible([publicOf(4),publicOf(7),publicOf(8)],[publicOf(2)]);
  await query("UPDATE dbo.properties SET country_code='LK' WHERE id=@pid",{pid:id(1)});
  // Wrong-country classification is rejected by the database, too.
  await assert.rejects(query("UPDATE dbo.public_listing_preferences SET country_code=N'XX' WHERE property_id=@pid",{pid:id(1)}));
  // Execute the exact production deletion batch against real constraints.
  await property(90,A,'inactive');await property(91,B,'inactive');
  const deleteSql=buildPropertyDeleteSql('WHERE id=@pid AND tenant_id=@tenant');
  const denied=await query(deleteSql,{pid:id(91),tenant:A});
  assert.equal(denied.recordset.length,0,'Foreign property cannot enter the deletion target');
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:id(91)})).recordset[0].n,1);
  const deleted=await query(deleteSql,{pid:id(90),tenant:A});
  assert.equal(deleted.recordset[0].id.toLowerCase(),id(90));
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.properties WHERE id=@pid',{pid:id(90)})).recordset[0].n,0);
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:id(90)})).recordset[0].n,0);
  assert.equal((await query(deleteSql,{pid:id(90),tenant:A})).recordset.length,0,'Repeated deletion is empty');
  // Other domain history must roll back preference cleanup as well.
  await pool.request().batch('CREATE TABLE dbo.property_delete_history_fixture(property_id UNIQUEIDENTIFIER REFERENCES dbo.properties(id));');
  await property(92,A,'inactive');
  await query('INSERT dbo.property_delete_history_fixture VALUES(@pid)',{pid:id(92)});
  await assert.rejects(query(deleteSql,{pid:id(92),tenant:A}),/REFERENCE constraint/);
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.properties WHERE id=@pid',{pid:id(92)})).recordset[0].n,1);
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:id(92)})).recordset[0].n,1,'Rollback preserves listing preference with retained history');
  // Real media/review history in the exact listing schema is also preserved.
  const protectedMedia=(await query('SELECT TOP 1 pref.property_id,pref.tenant_id FROM dbo.public_listing_preferences pref JOIN dbo.public_listing_media m ON m.listing_public_id=pref.public_id')).recordset[0];
  assert.ok(protectedMedia);
  await assert.rejects(query(deleteSql,{pid:protectedMedia.property_id,tenant:protectedMedia.tenant_id}),/REFERENCE constraint/);
  assert.equal((await query('SELECT COUNT(*) n FROM dbo.public_listing_preferences WHERE property_id=@pid',{pid:protectedMedia.property_id})).recordset[0].n,1);
  console.log('PROPERTY_DELETE_SQL=PASS unused_listing atomic_cleanup cross_tenant_denial repeated_delete history_rollback media_retention');
  // A 51st, older home must remain searchable. Run the production query, including
  // the server-only pilot scope, against the same disposable database.
  const execute=async(sql,params)=>(await query(sql,params)).recordset;
  const search=filters=>listEligible('LK',filters,execute);
  await query(`
    DECLARE @n INT=0;
    WHILE @n<56 BEGIN
      INSERT dbo.properties(id,tenant_id,status,propertytype,rentalvalues,createdat,country_code,bank_account_number)
      VALUES(NEWID(),@tenant,N'available',N'house',N'{"rent":45000}','2025-01-01T00:00:00+00:00',N'LK',N'SECRET BANK');
      SET @n+=1;
    END;
    UPDATE pref SET public_headline=N'Garden apartment', location_label=N'Fixture town'
    FROM dbo.public_listing_preferences pref JOIN dbo.properties p ON p.id=pref.property_id
    WHERE p.tenant_id=@tenant AND p.createdat='2025-01-01T00:00:00+00:00';
    INSERT dbo.properties(id,tenant_id,status,propertytype,rentalvalues,createdat,country_code)
      VALUES(@target,@tenant,N'available',N'apartment',N'{"monthlyRent":45000}','2024-01-01T00:00:00+00:00',N'LK');
    UPDATE dbo.public_listing_preferences SET public_headline=N'Balcony 50%_A',location_label=N'Galle ගාල්ල' WHERE property_id=@target;
  `,{tenant:A,target:id(700)});
  const filter={type:'residential',location:'gAlLe',maxRent:'45000'};
  const found=await search(filter);
  assert.equal(found.length,1);
  const target=found[0].public_id;
  assert.equal(toPublicDTO(found[0]).monthlyRent,45000);
  for(const location of ['ගාල්ල','50%_A','BALCONY']){
    assert.deepEqual((await search({...filter,location})).map(h=>h.public_id),[target]);
  }
  for(const other of [{maxRent:'44999'},{location:'%_B'},{location:'SECRET BANK'},{type:'commercial'},{pilotId:publicOf(8)}]){
    assert.equal((await search({...filter,...other})).length,0);
  }
  assert.deepEqual((await search({pilotId:target})).map(h=>h.public_id),[target]);
  const area={location:'Fixture town'};
  const first=await search(area);
  assert.equal(first.length,LISTING_PAGE_SIZE+1);
  const page=first.slice(0,LISTING_PAGE_SIZE);
  const after=page.at(-1).public_id;
  await property(702,A);
  await query("UPDATE dbo.public_listing_preferences SET location_label=N'Fixture town' WHERE property_id=@home",{home:id(702)});
  const rest=await search({...area,after});
  assert.equal(rest.length,6);
  assert.equal(rest[0].public_id,first.at(-1).public_id);
  assert.equal(new Set([...page,...rest].map(r=>r.public_id)).size,56);
  assert.equal((await search({...area,after:target})).length,0);
  await query("UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE public_id=@after",{after});
  assert.equal((await search({...area,after})).length,0);
  await query(`UPDATE dbo.properties SET rentalvalues=N'{"listingCategory":"retail","rent":78000}' WHERE id=@target`,{target:id(700)});
  for(const type of ['retail','commercial']){
    assert.deepEqual((await search({location:filter.location,type})).map(h=>h.public_id),[target]);
  }
  assert.equal((await search({...filter,maxRent:''})).length,0);
  // Even after 150 photos, each property keeps its own approved cover.
  const sample=page.slice(0,30).map(r=>r.public_id);
  await query(`INSERT dbo.public_listing_media(listing_public_id,display_order,alt_text,source_sha256,
    derivative_sha256,processor_version,image_bytes,media_status,rights_confirmed,privacy_reviewed)
    SELECT TRY_CONVERT(uniqueidentifier,j.value),slot.n,N'Test photo',@hash,@hash,N'test',128,N'ready',1,1
    FROM OPENJSON(@list) j CROSS JOIN (VALUES(0),(1),(2),(3),(4),(5),(6)) slot(n)`,
  {list:JSON.stringify(sample),hash:'e'.repeat(64)});
  const gallery=await listReadyPublicMedia(sample,execute);
  assert.equal(gallery.length,180);
  assert.equal(new Set(gallery.map(r=>r.listingPublicId)).size,30);
  console.log('LK_SEARCH_SQL=PASS older_match rent_boundary unicode commercial literal_filters stable_pages pilot_scope 30_covers');
  console.log('PUBLIC_LISTING_DISPOSABLE_SQL=PASS schema=double-applied; tenants=2; properties=9; legacy-backfill; media-withdrawal; media-review-audit; membership-revocation; optout; lease; vacancy; country; redaction');
}finally{
  if(pool){await pool.close().catch(()=>{});}
  if(master){await master.close().catch(()=>{});}
  if(created){docker(['rm','-f',container]);}
}
