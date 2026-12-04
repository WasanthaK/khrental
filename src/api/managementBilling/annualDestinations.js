import {randomUUID} from 'node:crypto';
import {problem} from './contract.js';

const invalid = text => problem(400, 'ANNUAL_DESTINATION_INVALID', text);
const table = 'dbo.management_sandbox_annual_destinations';
const fields = 'id, market, version, enabled, account_ref AS accountRef, payee, bank_name AS bankName, account_number AS accountNumber, qr_png AS qrPng';

function checkMarket(market) {
  if (!['LK','BN'].includes(market)) {throw invalid('Choose Sri Lanka or Brunei.');}
}

export async function destinationSchemaReady(q) {
  const [row] = await q("SELECT OBJECT_ID('dbo.management_sandbox_annual_destinations','U') AS ready");
  return Boolean(row?.ready);
}

export async function currentDestination(q, market) {
  checkMarket(market);
  const [row] = await q(`SELECT TOP 1 ${fields} FROM ${table} WHERE market=@market ORDER BY version DESC`, {market});
  return row || null;
}

export function displayDestination(row) {
  if (!row) {return null;}
  const {qrPng, ...details} = row;
  return {...details, qrImage: qrPng ? 'data:image/png;base64,' + qrPng.toString('base64') : null};
}

function field(value, limit) {
  if (typeof value !== 'string' || value.length > limit || /\p{Cc}/u.test(value)) {
    throw invalid('Check the length and format of the receiving account details.');
  }
  return value.trim();
}

export async function normalizeQr(value) {
  if (!value) {return null;}
  if (typeof value !== 'string' || value.length > 1400000) {throw invalid('Choose a PNG or JPEG up to 1 MB.');}
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) {throw invalid('Choose a PNG or JPEG image of the payment QR.');}
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 1048576) {throw invalid('Choose a PNG or JPEG up to 1 MB.');}
  try {
    const {default:sharp} = await import('sharp');
    const image = sharp(bytes, {limitInputPixels: 12000000});
    const info = await image.metadata();
    if (info.format !== match[1] || (info.pages || 1) !== 1) {throw new Error();}
    const png = await image.rotate().resize({width:1024,height:1024,fit:'inside',withoutEnlargement:true}).png().toBuffer();
    if (png.length > 1048576) {throw new Error();}
    return png;
  } catch {
    throw invalid('Choose a readable PNG or JPEG of the payment QR, cropped to the code.');
  }
}

export async function saveDestination({store, actorId, market, input, authorize}) {
  checkMarket(market);
  const accountRef = field(input.accountRef,80).toUpperCase();
  const payee = field(input.payee,160);
  const bankName = field(input.bankName,160) || null;
  const accountNumber = field(input.accountNumber,80) || null;
  if (!/^[A-Z0-9][A-Z0-9._/-]*$/.test(accountRef) || !payee || Boolean(bankName) !== Boolean(accountNumber)) {
    throw invalid('Enter a receiving account reference and payee. Bank transfers also need a bank name and account number.');
  }
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {throw invalid('Reload the payment details.');}
  const qrPng = await normalizeQr(input.qrImage);
  if (!accountNumber && !qrPng) {throw invalid('Add a bank account, a payment QR, or both.');}
  return store.locked('annual-destination:'+market, async q => {
    await authorize(q);
    const current = await currentDestination(q,market);
    if (current?.enabled && current.accountRef===accountRef && current.payee===payee && current.bankName===bankName &&
        current.accountNumber===accountNumber && (current.qrPng?.equals(qrPng || Buffer.alloc(0)) || (!current.qrPng && !qrPng))) {
      return displayDestination(current);
    }
    if ((current?.version || 0) !== input.expectedVersion) {throw problem(409,'ANNUAL_DESTINATION_CHANGED','Another administrator changed these details. Reload before saving.');}
    const row = {id:randomUUID(),market,enabled:true,version:input.expectedVersion+1,accountRef,payee,bankName,accountNumber,qrPng};
    await q(`INSERT ${table}(id,market,version,account_ref,payee,bank_name,account_number,qr_png,published_by)
      VALUES(@id,@market,@version,@accountRef,@payee,@bankName,@accountNumber,@qrPng,@actorId)`, {...row,actorId});
    await store.audit(q,{actorId,action:'sandbox.annual.destination',resourceId:row.id,current:{market,version:row.version},
      reason:'Published annual bank transfer instructions for new sandbox invoices.'});
    return displayDestination(row);
  });
}

export async function invoiceDestination(q, invoice) {
  if (!invoice.destinationId) {return null;}
  const [row] = await q(`SELECT ${fields} FROM ${table} WHERE id=@id AND market=@market AND account_ref=@accountRef`,
    {id:invoice.destinationId,market:invoice.market,accountRef:invoice.accountRef});
  return displayDestination(row);
}

export async function withdrawDestination({store,actorId,market,expectedVersion,authorize}) {
  checkMarket(market);
  return store.locked('annual-destination:'+market,async q=>{
    await authorize(q);
    const current=await currentDestination(q,market);
    if (!current || current.version!==expectedVersion) {throw problem(409,'ANNUAL_DESTINATION_CHANGED','Reload the current payment details before withdrawing them.');}
    if (!current.enabled) {return displayDestination(current);}
    const row={id:randomUUID(),market,version:current.version+1,enabled:false,accountRef:current.accountRef,payee:current.payee,bankName:null,accountNumber:null,qrPng:null};
    await q(`INSERT ${table}(id,market,version,enabled,account_ref,payee,published_by)
      VALUES(@id,@market,@version,0,@accountRef,@payee,@actorId)`,{...row,actorId});
    await store.audit(q,{actorId,action:'sandbox.annual.destination_withdrawn',resourceId:row.id,current:{market,version:row.version},
      reason:'Withdrew payment instructions for new sandbox invoices.'});
    return displayDestination(row);
  });
}
