import PracticeLease from './LeaseDraftReview.jsx';
import { requestMssqlApi } from '../../services/mssqlApiClient.js';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { platform as platformClient } from '../../services/platformClient';
import AgreementFormUI from './AgreementFormUI';
import SignatureForm from './SignatureForm.jsx';
import AgreementDocument from './AgreementDocument.jsx';
import { hasMissingAgreementFields } from '../../utils/documentUtils.js';
import { AGREEMENT_STATUS } from '../../constants/agreementStatus';
import { fetchAgreement as fetchAgreementRecord } from '../../services/agreementService';
import {
  generateAndAttachAgreementDocument,
  saveAgreementForStatus,
  updateAgreementCanonical
} from '../../services/agreementWorkflowService';
import { prepareRentalAgreementSignatories, matchesPendingRentalRoster } from '../../utils/rentalAgreementSignatories';

const offerBound=record=>{
  try{return Boolean((typeof record?.terms==='string'?JSON.parse(record.terms):record?.terms)?.rentalOfferEnquiry);}
  catch{return false;}
};
const normalizeAgreementRecord = (record) => {
  if (!record) {
    return record;
  }

  return {
    ...record,
    processedContent: record.processedContent ?? record.processedcontent ?? null,
    signedDocumentUrl: record.signedDocumentUrl ?? record.signed_document_url ?? record.signeddocumenturl ?? null
  };
};

const AgreementFormContainer = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [initialData, setInitialData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showSignatureForm, setShowSignatureForm] = useState(false);
  const [documentText, setDocumentText] = useState([]);
  const [agreement, setAgreement] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const sentEviaRequestRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    const loadAgreement = async () => {
      if (!id) {
        setLoading(false);
        return;
      }

      try {
        const data = normalizeAgreementRecord(await fetchAgreementRecord(id));
        if (!data) {
          throw new Error('Agreement not found');
        }

        if (!cancelled) {
          setInitialData(data);
          setAgreement(data);
        }
      } catch (error) {
        console.error('Error loading agreement:', error);
        if (!cancelled) {
          toast.error('Failed to load agreement');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadAgreement();

    return () => {
      cancelled = true;
    };
  }, [id]);

  const storeAgreementState = (record) => {
    const normalized = normalizeAgreementRecord(record);
    setAgreement(normalized);
    setInitialData(normalized);
    return normalized;
  };

  const getExistingAgreementId = (formData) => formData?.id || id || agreement?.id || null;

  const handleSubmit = async (formData, status = AGREEMENT_STATUS.DRAFT) => {
    try {
      const existingId = getExistingAgreementId(formData);

      if (status === AGREEMENT_STATUS.PENDING) {
        // Resolve the current global identity through the authenticated workspace
        // context, not app_users' obsolete default-tenant pointer. Retry on each
        // attempt so a transient lookup failure does not strand the draft.
        const { data: context, error: contextError } = await platformClient.auth.getTenantContext();
        if (contextError || !context?.tenantId || !context?.user?.id || !context?.user?.email) {
          throw new Error('Unable to load your signing profile. Please retry.');
        }
        setCurrentUser(context.user);
        const savedDraft = await saveAgreementForStatus({
          formData,
          status: AGREEMENT_STATUS.DRAFT,
          existingId
        });

        sentEviaRequestRef.current = false;
        // Retain the saved ID even if document preparation fails, so retry updates it.
        const normalizedDraft = storeAgreementState(savedDraft);
        const renderedText = [];
        const prepared = storeAgreementState(await generateAndAttachAgreementDocument({
          agreement: normalizedDraft,
          finalStatus: AGREEMENT_STATUS.REVIEW,
          onDocumentText: text => renderedText.push(text)
        }));
        setDocumentText(renderedText);
        setShowSignatureForm(true);
        toast.success(hasMissingAgreementFields(prepared.processedContent)
          ? 'Draft saved for review. Complete the highlighted details before sending.'
          : 'Agreement saved and prepared. Review the document and recipients before sending.', { id: 'agreement-preparation' });
        return;
      }

      const savedAgreement = await saveAgreementForStatus({
        formData,
        status,
        existingId
      });

      const normalizedAgreement = storeAgreementState(savedAgreement);
      toast.success(status === AGREEMENT_STATUS.REVIEW
        ? 'Agreement generated and saved for review'
        : 'Agreement saved successfully');

      if (!id) {
        navigate('/dashboard/agreements');
      } else {
        navigate(`/dashboard/agreements/${normalizedAgreement.id}`);
      }
    } catch (error) {
      console.error('Error handling agreement submission:', error);
      toast.error('Failed to save agreement: ' + error.message, { id: 'agreement-preparation' });
    }
  };

  const handleSignatureFormSuccess = async (signatureData) => {
    try {
      if (!agreement?.id) {
        throw new Error('Agreement ID is missing');
      }

      if (sentEviaRequestRef.current || agreement.eviasignreference) {
        throw new Error('An Evia signing request is already submitted. Do not resend.');
      }
      const { submitted, pending } = prepareRentalAgreementSignatories(signatureData?.signatories);

      // Send the prepared document that was available for review, without regenerating it.
      const documentAgreement = agreement;
      const documentUrl = documentAgreement.documenturl;
      if (typeof documentUrl !== 'string' || !/^(https?:\/\/|\/storage\/)/i.test(documentUrl)) {
        throw new Error('Generated agreement document URL is invalid');
      }

      const rosterRecord = await updateAgreementCanonical(agreement.id, { signatories_status: pending });
      if (!matchesPendingRentalRoster(rosterRecord?.signatories_status, pending)) {
        throw new Error('The two-signer roster could not be saved. No Evia request was sent.');
      }
      storeAgreementState(rosterRecord);

      const { sendDocumentForSignature } = await import('../../services/eviaSignService');

      const signatureResult = await sendDocumentForSignature({
        documentUrl,
        linkedDocument: documentText.length === 0 && documentUrl === documentAgreement.processedContent,
        title: signatureData.title || 'Rental Agreement',
        message: signatureData.message || 'Please sign this rental agreement',
        signatories: submitted,
        agreementId: agreement.id
      });

      if (!signatureResult?.success) {
        throw new Error(signatureResult?.error || 'Evia submission failed or is uncertain. Verify provider status before resending.');
      }
      sentEviaRequestRef.current = true;
      if (!signatureResult.requestId) {
        throw new Error('Evia returned no request reference. Do not resend; reconcile with Evia first.');
      }

      const updatedAgreement = normalizeAgreementRecord(await updateAgreementCanonical(agreement.id, {
        status: AGREEMENT_STATUS.PENDING,
        eviasignreference: signatureResult.requestId,
        signature_status: 'pending',
        signature_sent_at: new Date().toISOString()
      }));

      if (String(updatedAgreement?.eviasignreference || '') !== String(signatureResult.requestId)) {
        throw new Error('Evia request was sent but its reference was not confirmed in KH Rentals. Do not resend.');
      }
      storeAgreementState(updatedAgreement);
      setShowSignatureForm(false);
      toast.success('Agreement sent for signature successfully');
      navigate('/dashboard/agreements');
    } catch (error) {
      console.error('Error sending agreement for signature:', error);
      toast.error('Failed to send for signature: ' + error.message);
      throw error;
    }
  };

  useEffect(() => {
    const handleBeforeUnload = (event) => {
      if (id && initialData && !initialData.lease_rehearsal) {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [id, initialData]);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[60vh]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading agreement data...</p>
        </div>
      </div>
    );
  }

  if (initialData?.lease_rehearsal) {
    return <PracticeLease key={id} agreementId={id} request={requestMssqlApi} />;
  }

  // An incomplete review opens only the PDF. Do not mount signing controls
  // or initiate a provider session until the owner has completed the draft.
  if (showSignatureForm && hasMissingAgreementFields(agreement?.processedContent)) {
    return <AgreementDocument title="Draft · Missing details" documentUrl={agreement.documenturl}
      onClose={() => setShowSignatureForm(false)} />;
  }

  if (showSignatureForm) {
    return (
      <div className="bg-white p-4 sm:p-6 rounded-lg shadow-md w-full max-w-full overflow-x-auto">
        <SignatureForm
          agreement={agreement}
          currentUser={currentUser}
          documentText={documentText}
          onSuccess={handleSignatureFormSuccess}
          onCancel={() => setShowSignatureForm(false)}
        />
      </div>
    );
  }

  return (
    <div className="bg-white p-4 sm:p-6 rounded-lg shadow-md w-full max-w-full overflow-hidden">
      <div className="mb-6">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
          {id ? 'Edit Agreement' : 'Create New Agreement'}
        </h1>
        <p className="text-sm text-gray-600 mt-1">
          {id
            ? 'Update the details of this rental agreement'
            : 'Fill in the details to create a new rental agreement'}
        </p>
      </div>

      {offerBound(initialData)&&<p className="mb-4 rounded bg-blue-50 p-3">These rental terms and template are bound to the accepted offer. Use this page to review, generate and arrange signing. Deposit evidence, move-in checks and explicit activation remain in tenancy onboarding.</p>}
      <AgreementFormUI
        initialData={initialData}
        readOnly={Boolean(offerBound(initialData))}
        onSubmit={handleSubmit}
        onCancel={() => navigate('/dashboard/agreements')}
      />
    </div>
  );
};

export default AgreementFormContainer;
