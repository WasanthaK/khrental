import React, { useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import {
  getAuthorizationUrl,
  handleAuthCallback as eviaAuthCallback
} from '../../services/eviaSignService';
import { platform as platformClient } from '../../services/platformClient';
import Button from '../ui/Button';
import AgreementDocument from './AgreementDocument';
import { toast } from 'react-hot-toast';
import { fetchAppUser } from '../../services/appUserService';
import { prepareRentalAgreementSignatories } from '../../utils/rentalAgreementSignatories';
import { EVIA_SIGNATURE_ANCHORS } from '../../utils/documentUtils';

const AUTH_STORAGE_KEY = 'eviaSignAuth';

const SignatureForm = ({
  agreement = {},
  documentText,
  onSuccess = () => {},
  onCancel = () => {},
  currentUser = {}
}) => {
  // Debug logging at component mount
  console.log('SignatureForm MOUNTED with props:', {
    agreement,
    currentUser,
    hasOnSuccess: typeof onSuccess === 'function',
    hasOnCancel: typeof onCancel === 'function'
  });

  // Validate required data
  useEffect(() => {
    if (!agreement?.id) {
      console.error('SignatureForm: No agreement provided');
      toast.error('Missing agreement data');
      onCancel();
      return;
    }

    if (!currentUser?.id) {
      console.error('SignatureForm: No currentUser provided');
      toast.error('Missing user data');
      onCancel();
      return;
    }
  }, [agreement, currentUser, onCancel]);

  const [title, setTitle] = useState(() => {
    const propertyName = agreement?.property?.name || 'Property';
    return `Rental Agreement - ${propertyName}`;
  });

  const [message, setMessage] = useState(() => {
    const propertyName = agreement?.property?.name || 'the property';
    return `Please sign this rental agreement for ${propertyName}`;
  });

  const [signatories, setSignatories] = useState([
    {
      name: currentUser?.name || '',
      email: currentUser?.email || '',
      identifier: 'landlord',
      textMarker: EVIA_SIGNATURE_ANCHORS.landlord
    },
    {
      name: '',
      email: '',
      identifier: 'tenant',
      textMarker: EVIA_SIGNATURE_ANCHORS.tenant
    }
  ]);
  const [loading, setLoading] = useState(false);
  const submissionRef = useRef(false);
  const [previewChecked, setPreviewChecked] = useState(false);
  const [showDocument, setShowDocument] = useState(false);
  const [error, setError] = useState('');
  const [isEviaAuthenticated, setIsEviaAuthenticated] = useState(false);
  const [eviaUserEmail, setEviaUserEmail] = useState(null);
  const [platformSession, setPlatformSession] = useState(null);

  // Debug logging
  useEffect(() => {
    console.log('SignatureForm mounted with:', {
      agreement,
      currentUser,
      signatories
    });
  }, [agreement, currentUser, signatories]);

  // Check authentication status
  useEffect(() => {
    const checkPlatformAuth = async () => {
      try {
        const { data: { session }, error } = await platformClient.auth.getSession();
        if (error) {
          console.error('Error checking auth session:', error);
          setError('Authentication error: ' + error.message);
          return;
        }
        if (!session) {
          console.error('No auth session found');
          setError('Please log in to continue');

          // Only redirect if we're not in the middle of Evia Sign auth
          const isEviaAuthInProgress = sessionStorage.getItem('eviaAuthInProgress');
          if (!isEviaAuthInProgress) {
            const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
            window.location.href = `/login?returnUrl=${returnUrl}`;
          }
          return;
        }
        setPlatformSession(session);
        console.log('Auth session:', session);
      } catch (err) {
        console.error('Error in checkPlatformAuth:', err);
        setError('Authentication error: ' + err.message);
      }
    };

    checkPlatformAuth();

    // Subscribe to auth changes
    const { data: { subscription } } = platformClient.auth.onAuthStateChange(async (event, session) => {
      console.log('Auth state changed:', event, session);
      if (event === 'SIGNED_OUT') {
        setError('Please log in to continue');
        setPlatformSession(null);

        // Only redirect if we're not in the middle of Evia Sign auth
        const isEviaAuthInProgress = sessionStorage.getItem('eviaAuthInProgress');
        if (!isEviaAuthInProgress) {
          const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.href = `/login?returnUrl=${returnUrl}`;
        }
      } else if (event === 'SIGNED_IN') {
        setError('');
        setPlatformSession(session);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Check if we're returning from Evia Sign auth callback
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    const state = urlParams.get('state');

    if (code && state) {
      // Verify state to prevent CSRF
      const savedState = localStorage.getItem('eviaSignAuthState');
      if (state !== savedState) {
        setError('Invalid authentication state');
        return;
      }

      // Process the authentication callback
      eviaAuthCallback(code)
        .then(result => {
          setIsEviaAuthenticated(true);
          setEviaUserEmail(result.userEmail);
          setError('');

          // Restore form state if needed
          const savedState = JSON.parse(sessionStorage.getItem('signatureFormState') || '{}');
          if (savedState.title) {
            setTitle(savedState.title);
          }
          if (savedState.message) {
            setMessage(savedState.message);
          }
          if (savedState.signatories) {
            setSignatories(savedState.signatories);
          }

          // Clean up storage
          sessionStorage.removeItem('signatureFormState');

          // Remove the code and state from URL
          const newUrl = window.location.pathname;
          window.history.replaceState({}, '', newUrl);
        })
        .catch(error => {
          console.error('Error processing auth callback:', error);
          setError('Authentication failed: ' + error.message);
          setIsEviaAuthenticated(false);
          setEviaUserEmail(null);
        })
        .finally(() => {
          setLoading(false);
        });
    }
  }, []);

  // Check Evia Sign authentication status on mount
  useEffect(() => {
    const storedAuth = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || '{}');
    if (storedAuth.authToken && storedAuth.expiresAt && storedAuth.expiresAt > Date.now()) {
      setIsEviaAuthenticated(true);
      setEviaUserEmail(storedAuth.userEmail); // Store the Evia user email
    } else {
      setIsEviaAuthenticated(false);
      setEviaUserEmail(null);
    }
  }, []);

  // Load tenant data when component mounts
  useEffect(() => {
    console.log('Agreement tenant reference received:', agreement?.renteeid);

    const fetchTenantData = async () => {
      if (!agreement?.renteeid) {
        console.error('No tenant ID provided in agreement');
        return;
      }

      try {
        // Fetch the tenant details
        const renteeData = await fetchAppUser(agreement.renteeid);

        console.log('Fetched tenant data:', renteeData);

        if (!renteeData) {
          console.error('No tenant data found');
          toast.error('Tenant data not found');
          return;
        }

        // Update signatories with landlord (current user) and tenant data
        setSignatories(prev => [
          {
            // Landlord (current user)
            name: currentUser?.name || prev[0]?.name || '',
            email: currentUser?.email || prev[0]?.email || '',
            identifier: 'landlord',
            textMarker: prev[0]?.textMarker ?? EVIA_SIGNATURE_ANCHORS.landlord
          },
          {
            // Tenant (rentee)
            name: renteeData?.name || prev[1]?.name || '',
            email: renteeData?.email || renteeData?.contact_details?.email || prev[1]?.email || '',
            identifier: 'tenant',
            textMarker: prev[1]?.textMarker ?? EVIA_SIGNATURE_ANCHORS.tenant
          },
          ...prev.slice(2)
        ]);
      } catch (err) {
        console.error('Error in fetchTenantData:', err);
        toast.error('Failed to load tenant data');
      }
    };

    fetchTenantData();
  }, [agreement?.renteeid, currentUser]);

  // Function to handle Evia Sign authentication
  const handleEviaAuth = async () => {
    try {
      setLoading(true);
      setError('');

      console.log('Starting Evia Sign authentication process...');

      // Validate agreement object
      if (!agreement?.id) {
        throw new Error('Invalid agreement data');
      }

      // Store current form state in session storage
      const formState = {
        title: title || '',
        message: message || '',
        signatories: signatories || [],
        agreementId: agreement.id,
        timestamp: Date.now()
      };

      try {
        console.log('Saving form state before authentication');
        sessionStorage.setItem('signatureFormState', JSON.stringify(formState));
      } catch (storageError) {
        console.error('Error saving form state:', storageError);
        // Continue without saving state
      }

      // Set flag to indicate Evia Sign auth is in progress
      try {
        sessionStorage.setItem('eviaAuthInProgress', 'true');
      } catch (storageError) {
        console.error('Error setting auth progress flag:', storageError);
        // Continue without setting flag
      }

      // Get Evia Sign auth URL using the imported function
      const url = getAuthorizationUrl();
      console.log('Authentication URL generated:', url.substring(0, 50) + '...');

      // Calculate popup window position
      const width = 600;
      const height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;

      // Open popup window
      console.log('Opening authentication popup window');
      const popup = window.open(
        url,
        'EviaSignAuth',
        `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes,status=yes`
      );

      // Check if popup was blocked
      if (!popup || popup.closed || typeof popup.closed === 'undefined') {
        console.error('Popup was blocked by browser');
        throw new Error('Popup window was blocked. Please allow popups for this site.');
      }

      console.log('Authentication popup window opened successfully');

      // Check current localStorage state
      const currentAuthState = localStorage.getItem(AUTH_STORAGE_KEY);
      console.log('Current auth state:', currentAuthState ? 'Present (token exists)' : 'Not present');

      // Listen for messages from the popup window
      const messageHandler = (event) => {
        // Log incoming messages for debugging
        console.log('Received message from popup:', event.data);

        if (!event?.data?.type) {
          console.warn('Received invalid message:', event);
          return;
        }

        if (event.data.type === 'EVIA_AUTH_SUCCESS') {
          console.log('Authentication successful!');
          // Update authentication state
          setIsEviaAuthenticated(true);
          setEviaUserEmail(event.data.data?.userEmail || null);
          setError('');
          setLoading(false);

          // Clean up
          window.removeEventListener('message', messageHandler);
          try {
            sessionStorage.removeItem('eviaAuthInProgress');
          } catch (storageError) {
            console.error('Error removing auth progress flag:', storageError);
          }

          // Alert user for confirmation
          toast.success('Authentication successful! You can now send the document for signature.');
        } else if (event.data.type === 'EVIA_AUTH_ERROR') {
          console.error('Authentication error:', event.data.error);
          setError('Authentication failed: ' + (event.data.error || 'Unknown error'));
          setIsEviaAuthenticated(false);
          setEviaUserEmail(null);
          setLoading(false);

          // Clean up
          window.removeEventListener('message', messageHandler);
          try {
            sessionStorage.removeItem('eviaAuthInProgress');
          } catch (storageError) {
            console.error('Error removing auth progress flag:', storageError);
          }

          // Alert user for confirmation
          toast.error('Authentication failed: ' + (event.data.error || 'Unknown error'));
        }
      };

      window.addEventListener('message', messageHandler);

      // Clean up after 5 minutes (timeout)
      setTimeout(() => {
        window.removeEventListener('message', messageHandler);
        try {
          sessionStorage.removeItem('eviaAuthInProgress');
        } catch (storageError) {
          console.error('Error removing auth progress flag:', storageError);
        }
        setLoading(false);
        if (popup && !popup.closed) {
          popup.close();
        }
      }, 5 * 60 * 1000);

    } catch (err) {
      console.error('Error in handleEviaAuth:', err);
      setError('Evia Sign authentication error: ' + (err.message || 'An unexpected error occurred'));
      setLoading(false);
      try {
        sessionStorage.removeItem('eviaAuthInProgress');
      } catch (storageError) {
        console.error('Error removing auth progress flag:', storageError);
      }
    }
  };

  // Function to add a signatory
  const addSignatory = () => {
    setPreviewChecked(false);
    setSignatories([
      ...signatories,
      {
        name: '', 
        email: '', 
        identifier: `signatory-${signatories.length + 1}`, 
        textMarker: `For Signatory ${signatories.length + 1}:` 
      }
    ]);
  };

  // Function to remove a signatory
  const removeSignatory = (index) => {
    if (index < 2) {return;}
    setSignatories(signatories.filter((_, i) => i !== index));
  };

  // Function to handle form submission
  const linkedDocument = documentText.length === 0 && agreement.documenturl === (agreement.processedContent || agreement.processedcontent);
  const missingLocation = signatory => !linkedDocument && Boolean(signatory.textMarker)
    && !documentText.some(text => text.includes(signatory.textMarker));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submissionRef.current) {
      return;
    }
    submissionRef.current = true;
    setLoading(true);
    setError('');

    try {
      // First check platform authentication
      if (!platformSession) {
        console.error('No auth session found');
        setError('Please log in to continue');
        setLoading(false);
        return;
      }
      console.log('Authentication verified');

      if (!agreement.documenturl) {
        console.error('No document URL found in agreement:', agreement);
        setError('No document available. Please generate the document first.');
        setLoading(false);
        return;
      }
      console.log('Document URL verified:', agreement.documenturl);

      if (signatories.length < 1) {
        console.error('No signatories found');
        setError('At least one signatory is required');
        setLoading(false);
        return;
      }
      console.log('Signatories verified:', signatories);

      // Check for empty fields in signatories
      const hasEmptySignatoryFields = signatories.some(s => !s.name || !s.email || !s.identifier || !s.textMarker);
      if (hasEmptySignatoryFields) {
        console.error('Empty fields found in signatories');
        setError('Please fill in all signatory fields');
        setLoading(false);
        return;
      }
      console.log('Signatory fields all filled');

      prepareRentalAgreementSignatories(signatories);
      const missingIndex = signatories.findIndex(missingLocation);
      if (missingIndex >= 0) {
        document.getElementById(`signing-review-${missingIndex}-textMarker`)?.focus();
        return;
      }
      if (linkedDocument && !previewChecked) {
        throw new Error('Open the linked PDF and confirm the signature locations before sending.');
      }

      // Check Evia Sign authentication before proceeding
      const storedAuth = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || '{}');
      console.log('Checking Evia Sign auth:', {
        hasToken: !!storedAuth.authToken,
        tokenExpiry: storedAuth.expiresAt ? new Date(storedAuth.expiresAt).toLocaleString() : 'none',
        isValid: storedAuth.expiresAt && storedAuth.expiresAt > Date.now()
      });

      if (!storedAuth.authToken || !storedAuth.expiresAt || storedAuth.expiresAt <= Date.now()) {
        console.error('Evia Sign auth token missing or expired');
        setError('Please authenticate with Evia Sign before sending for signature');
        setIsEviaAuthenticated(false);
        setLoading(false);
        return;
      }
      console.log('Evia Sign authentication verified');

      // Prepare signature data
      const signatureData = {
        documentUrl: agreement.documenturl,
        title,
        message,
        signatories: signatories.map(s => ({
          name: s.name,
          email: s.email,
          identifier: s.identifier,
          textMarker: s.textMarker
        }))
      };
      console.log('Prepared signature data:', signatureData);

      console.log('Directly calling onSuccess handler with signature data');
      if (typeof onSuccess === 'function') {
        console.log('Calling onSuccess handler...');
        await onSuccess(signatureData);
        console.log('onSuccess call completed');
        toast.success('Document sent for signature successfully');
      } else {
        console.error('No onSuccess handler provided');
        setError('Configuration error: No onSuccess handler provided');
      }

      console.log('Form submission completed successfully');
    } catch (err) {
      console.error('Error submitting form:', err);
      setError(err.message || 'An error occurred during submission');
    } finally {
      submissionRef.current = false;
      setLoading(false);
      console.log('Form submission process ended');
    }
  };

  // Update the handleInputChange function to properly update signatory data
  const handleSignatoryChange = (index, field, value) => {
    if (field === 'textMarker') {setPreviewChecked(false);}
    setSignatories(prev => {
      const updated = [...prev];
      if (!updated[index]) {
        updated[index] = { name: '', email: '', identifier: '', textMarker: '' };
      }
      updated[index][field] = value;
      return updated;
    });
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-2xl max-h-[90dvh] overflow-y-auto">
        <h2 className="text-xl font-bold mb-4">Review and send agreement</h2>
        <p className="mb-4 text-gray-600">Your agreement is saved. Check the document and recipient details below. Sending invites the recipients to review and sign; it does not sign on their behalf.</p>
        <Button type="button" variant="secondary" onClick={() => setShowDocument(true)} disabled={loading || !agreement.documenturl}>
          Preview agreement
        </Button>
        {showDocument && <AgreementDocument documentUrl={agreement.documenturl} onClose={() => setShowDocument(false)} />}

        {/* Authentication Status Section */}
        <div className="mb-6 p-4 bg-gray-50 rounded-lg">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between">
            <div className="mb-4 md:mb-0">
              <h3 className="text-sm font-medium text-gray-700">Evia Sign Authentication Status</h3>
              <p className={`text-sm mt-1 ${isEviaAuthenticated ? 'text-green-600' : 'text-red-600 font-bold'}`}>
                {isEviaAuthenticated ? 'Authenticated ✓' : 'Not authenticated - Please authenticate before submitting'}
              </p>
              {isEviaAuthenticated && eviaUserEmail && (
                <p className="text-xs mt-1 text-gray-500">
                  Authenticated as: {eviaUserEmail.replace(/(.{2})(.*)(?=@)/, (_, start, rest) => start + '•'.repeat(rest.length))}
                </p>
              )}
              {!isEviaAuthenticated && (
                <p className="text-xs mt-1 text-orange-600">
                  You must authenticate with Evia Sign before you can submit the signature request.
                </p>
              )}
            </div>
            <Button
              type="button"
              onClick={handleEviaAuth}
              variant={isEviaAuthenticated ? "secondary" : "primary"}
              disabled={loading}
              className={!isEviaAuthenticated ? "bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded animate-pulse" : ""}
            >
              {isEviaAuthenticated ? 'Re-authenticate' : 'Authenticate with Evia Sign'}
            </Button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 p-3 bg-red-100 text-red-700 rounded">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <label htmlFor="signing-review-title" className="block text-sm font-medium text-gray-700 mb-1">
              Title
            </label>
            <input
              id="signing-review-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full p-2 border rounded"
              required
            />
          </div>

          <div className="mb-4">
            <label htmlFor="signing-review-message" className="block text-sm font-medium text-gray-700 mb-1">
              Message
            </label>
            <textarea
              id="signing-review-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full p-2 border rounded"
              rows="3"
              required
            />
          </div>

          <div className="mb-4">
            <p className="block text-sm font-medium text-gray-700 mb-1">
              Signatories
            </p>
            <p id="signing-marker-help" className="mb-3 text-sm text-gray-600">
              Evia places each signature at the matching text in the PDF. If your agreement uses different wording, copy that exact text from the preview.
            </p>
            {signatories.map((signatory, index) => (
              <div key={index} className="mb-4 p-3 border rounded bg-gray-50">
                <div className="flex justify-between items-center mb-2">
                  <h3 className="font-medium">Signatory #{index + 1}</h3>
                  {index > 1 && (
                    <button
                      type="button"
                      onClick={() => removeSignatory(index)}
                      className="text-red-600 hover:text-red-800"
                    >
                      Remove
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`signing-review-${index}-name`} className="block text-sm font-medium mb-1">Name</label>
                    <input
                      type="text"
                      id={`signing-review-${index}-name`}
                      value={signatory.name}
                      onChange={(e) => handleSignatoryChange(index, 'name', e.target.value)}
                      className="w-full p-2 border rounded"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor={`signing-review-${index}-email`} className="block text-sm font-medium mb-1">Email</label>
                    <input
                      type="email"
                      id={`signing-review-${index}-email`}
                      value={signatory.email}
                      onChange={(e) => handleSignatoryChange(index, 'email', e.target.value)}
                      className="w-full p-2 border rounded"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor={`signing-review-${index}-identifier`} className="block text-sm font-medium mb-1">Identifier</label>
                    <input
                      type="text"
                      id={`signing-review-${index}-identifier`}
                      value={signatory.identifier}
                      onChange={(e) => handleSignatoryChange(index, 'identifier', e.target.value)}
                      className="w-full p-2 border rounded"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor={`signing-review-${index}-textMarker`} className="block text-sm font-medium mb-1">Signature location text</label>
                    <input
                      type="text"
                      id={`signing-review-${index}-textMarker`}
                      aria-invalid={missingLocation(signatory)}
                      aria-describedby={missingLocation(signatory) ? `signing-marker-help missing-location-${index}` : 'signing-marker-help'}
                      value={signatory.textMarker}
                      onChange={(e) => handleSignatoryChange(index, 'textMarker', e.target.value)}
                      className="w-full p-2 border rounded"
                      required
                    />
                    {missingLocation(signatory) && (
                      <p id={`missing-location-${index}`} className="mt-1 text-sm text-red-700">
                        This text is missing from the prepared agreement. Copy the exact wording from the preview or revise the template.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={addSignatory}
              className="mt-2 text-blue-600 hover:text-blue-800"
            >
              + Add Signatory
            </button>
          </div>

          {linkedDocument && (
            <label className="mb-4 flex items-center gap-2">
              <input type="checkbox" checked={previewChecked} onChange={event => setPreviewChecked(event.target.checked)} required />
              I checked each signature location in the linked PDF preview.
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={onCancel}
              disabled={loading}
              variant="secondary"
            >
              Back to agreement
            </Button>
            {isEviaAuthenticated ? (
              <Button
                type="submit"
                disabled={loading}
              >
                {loading ? 'Processing...' : 'Send for Signature'}
              </Button>
            ) : (
              <div className="relative inline-block">
                <Button
                  type="button"
                  disabled={true}
                  title="Please authenticate with Evia Sign first"
                  className="bg-gray-400 cursor-not-allowed opacity-60"
                >
                  Send for Signature
                </Button>
                <div className="absolute opacity-0 group-hover:opacity-100 transition-opacity bg-gray-800 p-2 text-sm text-white rounded shadow-lg bottom-full left-1/2 transform -translate-x-1/2 mb-2">
                  Please authenticate with Evia Sign first
                </div>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

SignatureForm.propTypes = {
  documentText: PropTypes.arrayOf(PropTypes.string).isRequired,
  agreement: PropTypes.shape({
    id: PropTypes.string.isRequired,
    renteeid: PropTypes.string.isRequired,
    property: PropTypes.shape({
      name: PropTypes.string
    })
  }).isRequired,
  currentUser: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string,
    email: PropTypes.string
  }).isRequired,
  onSuccess: PropTypes.func,
  onCancel: PropTypes.func
};

export default SignatureForm;
