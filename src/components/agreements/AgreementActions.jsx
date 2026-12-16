import React, { useCallback, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { platform as platformClient } from '../../services/platformClient';
import { getSignatureStatus } from '../../services/eviaSignService';
import { STATUS } from '../../contexts/AgreementFormContext';
import { updateAgreementData } from '../../services/agreementService';
import { isMssqlApiEnabled } from '../../services/mssqlApiClient';
import Button from '../ui/Button';
import SignatureStatusBadge from '../ui/SignatureStatusBadge';
import SignatureStatusTracker from '../ui/SignatureStatusTracker';
import SignatureStatusNotification from '../ui/SignatureStatusNotification';
import SignatureProcessDetails from '../ui/SignatureProcessDetails';
import AgreementStatusDashboard from './AgreementStatusDashboard';
import AgreementDocument from './AgreementDocument';

const shortId = (value) => String(value || '').slice(0, 8);
const summarizeStoredSignatories = (value) => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed)
      ? parsed.map((entry) => ({
          type: entry?.type || null,
          status: entry?.status || null,
          hasSignedAt: Boolean(entry?.signed_at || entry?.signedAt)
        }))
      : [];
  } catch (_error) {
    return [{ parseError: true }];
  }
};

const summarizePolledSignatories = (value) => (
  Array.isArray(value)
    ? value.map((entry, index) => ({
        index,
        status: entry?.status
          ?? entry?.Status
          ?? entry?.signatoryStatus
          ?? entry?.SignatoryStatus
          ?? entry?.state
          ?? entry?.State
          ?? null,
        order: entry?.order ?? entry?.Order ?? null,
        keys: Object.keys(entry || {})
      }))
    : []
);

const AgreementActions = ({ agreement, onStatusChange, signatureManagementEnabled = true }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [showDocumentViewer, setShowDocumentViewer] = useState(false);
  const [error, setError] = useState(null);
  const [signatureStatus, setSignatureStatus] = useState(null);
  const [prevSignatureStatus, setPrevSignatureStatus] = useState(null);

  const [signatureData] = useState(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [lastChecked, setLastChecked] = useState(null);

  // Track if we've already sent for signature
  const hasSentForSignature = !!agreement.eviasignreference;

  // Track if we should show the send button - only in review status
  const showSendButton = agreement.status === 'review' && agreement.documenturl;
  const isSignatureComplete = ['signed', 'completed', 'active', 'closed'].includes(String(agreement.status || '').toLowerCase())
    || ['signed', 'completed', 'signing_complete'].includes(String(agreement.signature_status || '').toLowerCase());
  const retainedSignedDocumentUrl = [
    agreement.signed_document_url,
    agreement.signeddocumenturl,
    agreement.signature_pdf_url
  ].find((value) => String(value || '').includes('/storage/')) || null;
  const viewDocumentUrl = isSignatureComplete ? retainedSignedDocumentUrl : agreement.documenturl;

  // Track if we should disable the send button
  const disableSendButton = loading || hasSentForSignature ||
    agreement.status === STATUS.SIGNED || agreement.status === STATUS.PENDING_SIGNATURE;

  const checkSignatureStatus = useCallback(async () => {
    if (!agreement.eviasignreference) {
      return;
    }

    try {
      setIsCheckingStatus(true);
      const result = await getSignatureStatus(agreement.eviasignreference);

      if (!result.success) {
        throw new Error(result.error || 'Failed to get signature status');
      }

      setSignatureStatus(result.status);
      setLastChecked(new Date().toISOString());

      console.info('[EviaDiag] agreement_status_poll_observed', {
        agreementId: shortId(agreement.id),
        requestId: shortId(agreement.eviasignreference),
        canonicalAgreementStatus: agreement.status || null,
        canonicalSignatureStatus: agreement.signature_status || null,
        storedSignatories: summarizeStoredSignatories(agreement.signatories_status),
        polledStatus: result.status,
        polledRawStatus: result.rawStatus ?? null,
        polledSignatoryCount: Array.isArray(result.signatories) ? result.signatories.length : 0,
        polledSignatories: summarizePolledSignatories(result.signatories)
      });

      if (result.status === 'in_progress') {
        console.warn('[EviaDiag] partial_signature_not_persisted_by_polling', {
          agreementId: shortId(agreement.id),
          requestId: shortId(agreement.eviasignreference),
          storedSignatories: summarizeStoredSignatories(agreement.signatories_status),
          polledSignatories: summarizePolledSignatories(result.signatories)
        });
      }

      // Evia polling is advisory only. A browser-observed "completed" status
      // cannot write signatures, overwrite a retained PDF or change the
      // canonical agreement. Verified webhooks and server-side archival own
      // all terminal transitions; the signed-PDF view can safely reconcile
      // later using the authenticated, tenant-scoped server endpoint.
      if (result.status === 'completed') {
        console.info('[EviaDiag] completion_poll_waiting_for_verified_archive', {
          agreementId: shortId(agreement.id),
          requestId: shortId(agreement.eviasignreference),
          canonicalAgreementStatus: agreement.status || null,
          hasRetainedSignedPdf: Boolean(retainedSignedDocumentUrl)
        });
      }
    } catch (error) {
      console.error('Error checking signature status:', error);
      setError(error.message);
      toast.error('Failed to check signature status');
    } finally {
      setIsCheckingStatus(false);
    }
  }, [agreement?.eviasignreference, agreement?.id, agreement?.signatories_status, agreement?.signature_status, agreement?.status, retainedSignedDocumentUrl]);

  useEffect(() => {
    // Check signature status when component mounts or reference changes
    if (signatureManagementEnabled && agreement.eviasignreference) {
      checkSignatureStatus();
    }
  }, [agreement?.eviasignreference, checkSignatureStatus, signatureManagementEnabled]);

  // Set up automatic status checking every 2 minutes if we have a reference
  useEffect(() => {
    let intervalId = null;

    // We'll use polling as a fallback if we have a reference and status isn't completed
    if (signatureManagementEnabled && agreement.eviasignreference &&
        (agreement.status !== STATUS.SIGNED &&
         signatureStatus !== 'completed')) {

      // Check every 2 minutes
      intervalId = setInterval(() => {
        if (document.visibilityState === 'hidden') {
          return;
        }
        console.log('Polling signature status...');
        checkSignatureStatus();
      }, 120000); // 2 minutes

      console.log('Set up polling for signature status updates');
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [agreement?.eviasignreference, agreement?.status, signatureStatus, signatureManagementEnabled, checkSignatureStatus]);

  // Update previous status when current status changes
  useEffect(() => {
    if (signatureStatus && signatureStatus !== prevSignatureStatus) {
      setPrevSignatureStatus(signatureStatus);
    }
  }, [prevSignatureStatus, signatureStatus]);

  // Add real-time subscription to agreement updates
  useEffect(() => {
    if (!agreement?.id) {
      return;
    }

    if (isMssqlApiEnabled()) {
      return undefined;
    }

    const handleAgreementUpdate = (payload) => {
      console.log('Real-time agreement update received:', payload);
      const updatedAgreement = payload.new;

      if (!updatedAgreement) {
        return;
      }

      // Update local status
      if (updatedAgreement.signature_status !== signatureStatus) {
        setPrevSignatureStatus(signatureStatus);
        setSignatureStatus(updatedAgreement.signature_status);
        setLastChecked(new Date().toISOString());

        // Show appropriate notification based on status
        if (updatedAgreement.signature_status === 'completed') {
          toast.success('Agreement has been fully signed!');
        } else if (updatedAgreement.signature_status === 'in_progress') {
          toast('A signatory has completed their signature');
        } else if (updatedAgreement.signature_status === 'pending') {
          toast('Signature request has been received');
        }
      }

      // Call parent handler if agreement status changed
      if (onStatusChange && updatedAgreement.status !== agreement.status) {
        onStatusChange(updatedAgreement.status);
      }
    };

    // Subscribe to agreement changes
    const agreementSubscription = platformClient
      .channel(`agreement_${agreement.id}`)
      .on('postgres_changes', { 
        event: 'UPDATE',
        schema: 'public', 
        table: 'agreements',
        filter: `id=eq.${agreement.id}`
      }, handleAgreementUpdate)
      .subscribe();

    console.log(`Subscribed to real-time updates for agreement ${agreement.id}`);

    // Cleanup
    return () => {
      if (agreementSubscription) {
        platformClient.removeChannel(agreementSubscription);
        console.log(`Unsubscribed from real-time updates for agreement ${agreement.id}`);
      }
    };
  }, [agreement?.id, agreement?.status, onStatusChange, signatureStatus]);

  const refreshSignatureStatus = async () => {
    if (!agreement.eviasignreference) {
      return;
    }

    try {
      setIsCheckingStatus(true);
      const result = await getSignatureStatus(agreement.eviasignreference);

      if (!result.success) {
        throw new Error(result.error || 'Failed to get signature status');
      }

      setSignatureStatus(result.status);
      setLastChecked(new Date().toISOString());

      // If status is completed but DB doesn't reflect it, update accordingly
      if (result.status === 'completed' && agreement.status !== STATUS.SIGNED) {
        await checkSignatureStatus(); // Observation only: the webhook owns canonical updates
      }

      toast.success('Signature status refreshed');
    } catch (error) {
      console.error('Error refreshing signature status:', error);
      setError(error.message);
      toast.error('Failed to refresh signature status');
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleViewDocument = () => {
    if (viewDocumentUrl) {
      setShowDocumentViewer(true);
    } else if (isSignatureComplete) {
      toast.error('Signed document is still being retained. Please try again shortly.');
    } else {
      toast.error('No document available');
    }
  };

  // Reset signature status for a new attempt
  const handleResetSignatureStatus = async () => {
    try {
      setLoading(true);

      await updateAgreementData(agreement.id, {
        status: STATUS.REVIEW,
        eviasignreference: null,
        updatedat: new Date().toISOString()
      });

      // Clear local status state
      setSignatureStatus(null);
      setPrevSignatureStatus(null);

      // Notify parent component of status change
      if (onStatusChange) {
        onStatusChange(STATUS.REVIEW);
      }
      toast.success('Signature request has been reset');
    } catch (error) {
      console.error('Error resetting signature status:', error);
      setError(error.message);
      toast.error('Failed to reset signature status');
    } finally {
      setLoading(false);
    }
  };

  // Map Evia status to our status format
  const mapStatusForTracker = (eviaStatus) => {
    if (!eviaStatus) {
      return null;
    }

    // Convert to string to ensure safe comparison
    const statusStr = String(eviaStatus);

    switch (statusStr) {
      case 'pending':
      case 'pending_signature':
        return 'pending_signature';
      case 'in_progress':
      case 'partially_signed':
        return 'partially_signed';
      case 'completed':
        return 'signed';
      default:
        return statusStr;
    }
  };

  return (
    <div className="flex flex-col space-y-3">
      <div className="flex flex-wrap gap-2 items-center justify-end">
        {/* View Document Button */}
        {viewDocumentUrl && (
          <Button
            size="sm"
            intent="secondary"
            className="min-w-[100px] text-xs sm:text-sm px-2 py-1 sm:px-3 sm:py-1.5 whitespace-nowrap"
            onClick={handleViewDocument}
          >
            View Document
          </Button>
        )}

        {/* Send for Signature Button - only shown in review status */}
        {signatureManagementEnabled && showSendButton && (
          <Button
            size="sm"
            intent="primary"
            className="min-w-[140px] text-xs sm:text-sm px-2 py-1 sm:px-3 sm:py-1.5 whitespace-nowrap"
            onClick={() => navigate(`/dashboard/agreements/${agreement.id}`)}
            loading={loading}
            disabled={disableSendButton}
          >
            Review and send
          </Button>
        )}

        {/* Check Status Button - only shown when there's a signature in progress */}
        {signatureManagementEnabled && agreement.eviasignreference && (
          <Button
            size="sm"
            intent="secondary"
            className="min-w-[120px] text-xs sm:text-sm px-2 py-1 sm:px-3 sm:py-1.5 whitespace-nowrap"
            onClick={refreshSignatureStatus}
            loading={isCheckingStatus}
          >
            Check Status
          </Button>
        )}
      </div>

      {/* Signature Status Section */}
      {signatureStatus && (
        <div className="mt-2 p-3 border border-gray-200 rounded-md bg-gray-50">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-gray-600">Status:</span>
              <SignatureStatusBadge status={signatureStatus} />
            </div>
            <div className="text-xs text-gray-500">
              Last checked: {lastChecked ? new Date(lastChecked).toLocaleString() : 'Never'}
            </div>
          </div>

          <div className="mt-3">
            <SignatureStatusTracker status={mapStatusForTracker(signatureStatus)} />
          </div>

          {signatureStatus !== prevSignatureStatus && (
            <div className="mt-3">
              <SignatureStatusNotification
                prevStatus={prevSignatureStatus}
                currentStatus={signatureStatus}
              />
            </div>
          )}

          {signatureData && (
            <div className="mt-4">
              <SignatureProcessDetails data={signatureData} />
            </div>
          )}
        </div>
      )}

      {/* Dev Tools - only show in development mode or for admin roles */}
      {signatureManagementEnabled && (process.env.NODE_ENV === 'development' || agreement.status === 'pending_signature') && 
        agreement.eviasignreference && (
        <div className="mt-4 text-xs">
          <details className="p-2 border rounded border-gray-200">
            <summary className="cursor-pointer font-medium mb-2">Advanced Options</summary>
            <div className="space-y-2 pt-2">
              <p className="text-gray-500 mb-2">These options are for troubleshooting the signature process.</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  intent="danger"
                  variant="outline"
                  onClick={handleResetSignatureStatus}
                  className="text-xs px-2 py-1"
                >
                  Reset Signature
                </Button>
                <Button
                  size="xs"
                  intent="secondary"
                  variant="outline"
                  onClick={refreshSignatureStatus}
                  className="text-xs px-2 py-1"
                >
                  Force Refresh
                </Button>
              </div>
            </div>
          </details>
        </div>
      )}

      {signatureManagementEnabled && error && (
        <div className="mt-2 p-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded">
          {error}
        </div>
      )}

      {showDocumentViewer && viewDocumentUrl && (
        <AgreementDocument documentUrl={viewDocumentUrl} onClose={() => setShowDocumentViewer(false)} />
      )}

      <AgreementStatusDashboard
        agreement={agreement}
        signatureStatus={signatureStatus}
        showSignatureReference={signatureManagementEnabled}
      />
    </div>
  );
};

export default AgreementActions;
