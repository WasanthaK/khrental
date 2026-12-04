import {createHash} from 'node:crypto';
import {identifier,problem} from './contract.js';
import {validatePaymentProofBytes} from '../platform/paymentProofAccess.js';

export const proofExtensions={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'};
export async function proofSchemaReady(q) {
  const [row]=await q("SELECT OBJECT_ID('dbo.management_sandbox_annual_proofs','U') AS proofTable");
  return Boolean(row?.proofTable);
}

const missing=()=>problem(404,'ANNUAL_PROOF_MISSING','This transfer proof was not found.');
const conflict=message=>problem(409,'ANNUAL_PROOF_REVIEW',message);
export async function requireProofSchema(q) {
  if(!await proofSchemaReady(q)){throw problem(503,'ANNUAL_PROOF_SETUP','Transfer proof uploads are awaiting database setup.');}
}

const metadata=`SELECT p.id,p.invoice_id AS invoiceId,p.submitted_at AS submittedAt,p.status,
  p.media_type AS mediaType,p.review_note AS reviewNote,p.receipt_id AS receiptId,p.reviewed_at AS reviewedAt
  FROM dbo.management_sandbox_annual_proofs p JOIN dbo.management_sandbox_annual_invoices i ON i.id=p.invoice_id`;

export const workspaceProofs=(q,tenantId)=>q(metadata+' WHERE i.tenant_id=@tenantId ORDER BY p.submitted_at DESC,p.id',{tenantId});

export function submitAnnualProof({store,tenantId,actorId,invoiceId,proofId,bytes,mediaType}) {
  const id=identifier(proofId),invoice=identifier(invoiceId);
  if(!Object.hasOwn(proofExtensions,mediaType)){throw problem(415,'ANNUAL_PROOF_TYPE','Choose a PDF, PNG or JPEG.');}
  validatePaymentProofBytes(bytes,proofExtensions[mediaType]);
  const digest=createHash('sha256').update(bytes).digest('hex');
  return store.locked(tenantId,async q=>{
    await store.assertActor(q,tenantId,actorId);
    await requireProofSchema(q);
    const [bill]=await q(`SELECT i.total_minor AS totalMinor,COALESCE((SELECT SUM(amount_minor) FROM dbo.management_sandbox_annual_receipts WHERE invoice_id=i.id),0) AS receivedMinor
      FROM dbo.management_sandbox_annual_invoices i JOIN dbo.management_billing_accounts a ON a.tenant_id=i.tenant_id
      JOIN dbo.tenants t ON t.id=i.tenant_id WHERE i.id=@invoice AND i.tenant_id=@tenantId
      AND a.annual_bank_transfer=1 AND t.status='active' AND t.[plan]='development-testing'`,{tenantId,invoice});
    if(!bill){throw problem(404,'ANNUAL_INVOICE_MISSING','Annual invoice not found in this workspace.');}
    const [prior]=await q('SELECT invoice_id,submitted_by,file_hash FROM dbo.management_sandbox_annual_proofs WHERE id=@id',{id});
    if(prior){
      if(identifier(prior.invoice_id)!==invoice||identifier(prior.submitted_by)!==identifier(actorId)||prior.file_hash!==digest){
        throw conflict('This submission identifier is already in use. Choose the file again.');
      }
      return {id};
    }
    if(bill.receivedMinor>=bill.totalMinor){throw conflict('This invoice is fully paid. Refresh your payment status.');}
    const [pending]=await q("SELECT id,file_hash FROM dbo.management_sandbox_annual_proofs WHERE invoice_id=@invoice AND status='pending'",{invoice});
    if(pending){
      if(pending.file_hash===digest){return {id:identifier(pending.id)};}
      throw conflict('Global Admin is already reviewing a transfer proof for this invoice.');
    }
    await q(`INSERT dbo.management_sandbox_annual_proofs(id,invoice_id,submitted_by,media_type,file_hash,file_bytes)
      VALUES(@id,@invoice,@actorId,@mediaType,@digest,@bytes)`,{id,invoice,actorId,mediaType,digest,bytes});
    await store.audit(q,{tenantId,actorId,action:'sandbox.annual.proof_submitted',resourceId:id,current:{invoice,digest},reason:'Owner submitted bank transfer evidence for review.'});
    return {id};
  });
}

export const pendingAnnualProofs=q=>q(`SELECT p.id,i.tenant_id AS tenantId,t.name AS workspace,i.invoice_reference AS invoiceRef,p.submitted_at AS submittedAt
  FROM dbo.management_sandbox_annual_proofs p JOIN dbo.management_sandbox_annual_invoices i ON i.id=p.invoice_id
  JOIN dbo.tenants t ON t.id=i.tenant_id WHERE p.status='pending' ORDER BY p.submitted_at,p.id`);

export async function downloadAnnualProof(q,id) {
  const [file]=await q('SELECT media_type AS mediaType,file_bytes AS bytes FROM dbo.management_sandbox_annual_proofs WHERE id=@id',{id:identifier(id)});
  if(!file){throw missing();}
  return file;
}

export async function returnAnnualProof({store,actorId,input,authorize}) {
  const tenantId=identifier(input.tenantId),id=identifier(input.id);
  const note=typeof input.reason==='string'?input.reason.trim():'';
  if(!note||note.length>500){throw problem(400,'ANNUAL_PROOF_NOTE','Enter a reason the owner can act on (up to 500 characters).');}
  return store.locked(tenantId,async q=>{
    await authorize(q);
    const [file]=await q(metadata+' WHERE i.tenant_id=@tenantId AND p.id=@id',{tenantId,id});
    if(!file){throw missing();}
    if(file.status==='returned'&&file.reviewNote===note){return {id};}
    if(file.status!=='pending'){throw conflict('This proof has already been reviewed. Refresh the register.');}
    await q("UPDATE dbo.management_sandbox_annual_proofs SET status='returned',review_note=@note,reviewed_by=@actorId,reviewed_at=SYSUTCDATETIME() WHERE id=@id",{id,actorId,note});
    await store.audit(q,{actorId,tenantId,action:'sandbox.annual.proof_returned',resourceId:id,current:{invoiceId:file.invoiceId,note},reason:'Returned transfer evidence to the owner.'});
    return {id};
  });
}

// Called under the same workspace transaction as the verified receipt.
export async function checkReceiptProof(q,invoiceId,id,receiptId) {
  if(!await proofSchemaReady(q)){
    if(id){throw conflict('Proof review is awaiting database setup.');}
    return;
  }
  if(receiptId){
    const [linked]=await q('SELECT id FROM dbo.management_sandbox_annual_proofs WHERE receipt_id=@receiptId',{receiptId});
    if((linked?identifier(linked.id):null)!==id){throw conflict('This bank credit already has a recorded decision.');}
    return;
  }
  const [pending]=await q("SELECT id FROM dbo.management_sandbox_annual_proofs WHERE invoice_id=@invoiceId AND status='pending'",{invoiceId});
  if((pending?identifier(pending.id):null)!==id){throw conflict('Reload the register and review the owner’s current transfer proof.');}
}
