import {selectionKey,readSelection,saveSelection} from '../utils/brokerSelection.js';
import {brokerEntry} from '../utils/brokerEntry.js';
import {useStockDraft} from '../hooks/useStockDraft.js';
import { LISTING_CATEGORIES, normalizeListingCategory } from '../utils/listingCategories.js';
import { propertyImageDisplayUrl } from '../utils/propertyDetailFields.js';
import { getActiveTenantId } from '../services/requestContext.js';
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { fetchData, updateData, getPropertyFixedUtilities, savePropertyFixedUtilities } from '../services/platformClient';
import { saveImage, deleteFile, STORAGE_BUCKETS, BUCKET_FOLDERS } from '../services/fileService';
import '../utils/helpers';
import { PROPERTY_TYPES, PROPERTY_COUNTRIES, normalizePropertyCountry } from '../utils/constants';
import { fromDatabaseFormat } from '../utils/databaseUtils';
import { toast } from 'react-hot-toast';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// UI Components
import FormInput from '../components/ui/FormInput';
import FormTextarea from '../components/ui/FormTextarea';
import ImageUpload from '../components/common/ImageUpload';
import DynamicList from '../components/ui/DynamicList';
import '../components/ui/KeyValuePairs';
import PropertyAmenities from '../components/properties/PropertyAmenities';
import PropertyAvailability from '../components/properties/PropertyAvailability';
import PropertyMap from '../components/properties/PropertyMap';
import PropertyUnits from '../components/properties/PropertyUnits';
import PropertyInvoiceBilling from '../components/properties/PropertyInvoiceBilling';
import { isInvoiceMasterUiEnabled } from '../utils/invoiceMasterRollout.js';
import { useAuth } from '../hooks/useAuth';
import { hasPermission, PERMISSIONS } from '../utils/accessPolicy.js';

const createInitialPropertyData = requestedCountry => ({
    name: '',
    address: '',
    country_code: ['LK','BN'].includes(requestedCountry)?requestedCountry:'',
    bank_name: '',
    bank_branch: '',
    bank_account_number: '',
    unitconfiguration: '',
    rentalvalues: {
      rent: '',
      deposit: '',
      listingCategory: '',
    },
    checklistitems: [],
    terms: {},
    images: [],
    description: '',
    status: 'active',
    propertytype: '',
    squarefeet: '',
    yearbuilt: '',
    availablefrom: null,
    amenities: [],
    electricity_rate: '',
    water_rate: '',
  });

const PropertyForm = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEditMode = !!id;
  const options=new URLSearchParams(useLocation().search);
  const requestedCountry=options.get('country');
  const entry=brokerEntry(options);
  const brokerSetup=!id&&window._env_?.VITE_LK_BROKER_COORDINATION==='true'&&window._env_?.VITE_LK_BROKER_MEDIA==='true';
  const privateEntry=brokerSetup&&requestedCountry==='LK'&&options.get('private')==='1';
  const { user, membership, activeTenantId } = useAuth();
  const canEditInvoiceMaster = isInvoiceMasterUiEnabled && hasPermission({ user, membership }, PERMISSIONS.TENANT_SETTINGS_MANAGE);

  // DND sensors setup - moved outside of render loop
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor)
  );

  // Initial form data

  // Form state
  const stockDraft=useStockDraft({kind:'property',parentId:privateEntry&&entry?.find?'broker-LK':'',userId:user?.id,tenantId:activeTenantId,enabled:!isEditMode,
    initialData:createInitialPropertyData(isEditMode?null:requestedCountry)});
  const {data:formData,setData:setFormData,coordinates:propertyCoordinates,setCoordinates:setPropertyCoordinates}=stockDraft;
  const canKeepPrivate=brokerSetup&&formData.country_code==='LK'&&['active','available','inactive'].includes(formData.status)&&
    ['house','apartment','condo','residential'].includes(String(formData.propertytype).toLowerCase());
  // Privacy lives in the saved stock draft so a reload cannot silently
  // make the property available again. An explicit private entry also
  // protects an existing, as-yet-unsubmitted draft on this tab.
  useEffect(()=>{
    if(privateEntry){setFormData(prev=>['active','available'].includes(prev.status)?{...prev,status:'inactive'}:prev);}
  },[privateEntry,setFormData]);
  const privateHome=canKeepPrivate&&formData.status==='inactive';
  const [fixedUtilities, setFixedUtilities] = useState([]);

  // UI state
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [imagesBusy,setImagesBusy]=useState(false);
  const imagesBusyRef=useRef(false);
  const [error, setError] = useState(null);
  const [, setUploadedImages] = useState([]);
  const [, setExistingImages] = useState([]);
  const [, setImagesToDelete] = useState([]);
   // Track which image is the profile picture

  // Fetch property data if in edit mode
  useEffect(() => {
    const controller=new AbortController();
    if (!isEditMode) {
      setExistingImages([]);setUploadedImages([]);setImagesToDelete([]);setFixedUtilities([]);
      setLoading(false);setError(null);
      return () => controller.abort();
    }
    setFormData(createInitialPropertyData(null));
    setExistingImages([]);setUploadedImages([]);setImagesToDelete([]);setFixedUtilities([]);setPropertyCoordinates(null);setError(null);
    const fetchPropertyData = async () => {
      if (isEditMode) {
        try {
          setLoading(true);
          const { data, error } = await fetchData({
            table: 'properties',
            signal:controller.signal,
            filters: [{ column: 'id', operator: 'eq', value: id }],
          });

          if (controller.signal.aborted) {return;}
          if (error) {
            throw error;
          }

          if (!Array.isArray(data) || data.length===0) {throw new Error('This property is not available in the selected workspace.');}
          if (data && data.length > 0) {
            const property = fromDatabaseFormat(data[0]);

            // Ensure rentalvalues is properly structured
            const rentalvalues = typeof property.rentalvalues === 'string' 
              ? JSON.parse(property.rentalvalues)
              : property.rentalvalues || { rent: '', deposit: '' };

            // Ensure arrays are properly initialized
            const checklistitems = Array.isArray(property.checklistitems)
              ? property.checklistitems
              : [];

            const amenities = Array.isArray(property.amenities)
              ? property.amenities
              : [];

            const images = Array.isArray(property.images)
              ? property.images
              : [];

            setFormData({
              name: property.name || '',
              address: property.address || '',
              country_code: property.country_code || '',
              bank_name: property.bank_name || '',
              bank_branch: property.bank_branch || '',
              bank_account_number: property.bank_account_number || '',
              unitconfiguration: property.unitconfiguration || '',
              rentalvalues: {...rentalvalues,listingCategory:rentalvalues.listingCategory||rentalvalues.listingcategory||(['house','apartment','condo'].includes(property.propertytype)?'residential':'')},
              checklistitems,
              terms: property.terms || {},
              images,
              description: property.description || '',
              status: property.status || 'active',
              propertytype: property.propertytype || '',
              squarefeet: property.squarefeet || '',
              yearbuilt: property.yearbuilt || '',
              availablefrom: property.availablefrom || null,
              amenities,
              electricity_rate: property.electricity_rate || '',
              water_rate: property.water_rate || '',
            });

            const fixedUtilityResult = await getPropertyFixedUtilities(id,{signal:controller.signal});
            if (controller.signal.aborted) {return;}
            if (fixedUtilityResult.error) {
              console.warn('Could not load property fixed utilities:', fixedUtilityResult.error.message);
              setFixedUtilities([]);
            } else {
              setFixedUtilities((fixedUtilityResult.data?.configs || []).map((config) => ({
                utilityType: config.utilitytype || '',
                fixedAmount: String(config.fixedamount ?? '')
              })));
            }

            if (property.coordinates && typeof property.coordinates === 'object') {
              setPropertyCoordinates(property.coordinates);
            } else if (typeof property.coordinates === 'string') {
              try {
                const parsedCoordinates = JSON.parse(property.coordinates);
                if (parsedCoordinates && parsedCoordinates.lat != null && parsedCoordinates.lng != null) {
                  setPropertyCoordinates({
                    lat: Number(parsedCoordinates.lat),
                    lng: Number(parsedCoordinates.lng)
                  });
                } else {
                  setPropertyCoordinates(null);
                }
              } catch (_error) {
                setPropertyCoordinates(null);
              }
            } else if (property.latitude != null && property.longitude != null) {
              setPropertyCoordinates({
                lat: Number(property.latitude),
                lng: Number(property.longitude)
              });
            } else {
              setPropertyCoordinates(null);
            }

            // Set existing images if any
            setExistingImages(images);
          }
        } catch (error) {
          if (controller.signal.aborted) {return;}
          console.error('Error fetching property:', error);
          setError(error.message);
        } finally {
          if (!controller.signal.aborted) {setLoading(false);}
        }
      }
    };

    fetchPropertyData();
    return () => controller.abort();
  }, [id, isEditMode, activeTenantId, requestedCountry, user?.id, membership?.status, setFormData, setPropertyCoordinates]);

  // Handle input changes
  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  // Handle rental values changes
  const handleRentalValueChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      rentalvalues: {
        ...prev.rentalvalues,
        [name]: value,
      },
    }));
  };

  const addFixedUtility = () => {
    setFixedUtilities((current) => [...current, { utilityType: '', fixedAmount: '' }]);
  };

  const updateFixedUtility = (index, field, value) => {
    setFixedUtilities((current) => current.map((item, itemIndex) => (
      itemIndex === index ? { ...item, [field]: value } : item
    )));
  };

  const removeFixedUtility = (index) => {
    setFixedUtilities((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  // Handle status change
  const handleStatusChange = (status) => {
    setFormData(prev => ({
      ...prev,
      status,
    }));
  };

  // Handle available from date change
  const handleAvailableFromChange = (date) => {
    setFormData(prev => ({
      ...prev,
      availablefrom: date,
    }));
  };

  // Handle property type change
  const handlePropertyTypeChange = (e) => {
    const { value } = e.target;
    setFormData(prev => ({
      ...prev,
      propertytype: value,
    }));
  };

  // Handle amenities change
  const handleAmenitiesChange = (amenities) => {
    setFormData(prev => ({
      ...prev,
      amenities,
    }));
  };

  const handleCoordinatesChange = (nextCoordinates) => {
    setPropertyCoordinates(nextCoordinates);
  };

  // Handle checklist items change
  const handleChecklistItemsChange = (checklistitems) => {
    setFormData(prev => ({
      ...prev,
      checklistitems,
    }));
  };

  // Organize images by category
  const organizeImagesByCategory = (images) => {
    // Debug output to check what we're receiving
    console.log('Property images received for organization:', images);

    if (!images || images.length === 0) {
      console.log('No property images found to organize');
      return [];
    }

    // Clone the images array and ensure each image has all required properties
    const sortedImages = [...images].map((img, index) => {
      // Handle both string URLs and object format
      if (typeof img === 'string') {
        return {
          image_url: img,
          image_type: 'exterior', // Default category for backward compatibility
          uploaded_at: new Date().toISOString(),
          order: index // Add order value
        };
      }

      return {
        ...img,
        image_url: img.image_url || img, // Handle both formats
        image_type: img.image_type || 'exterior',
        uploaded_at: img.uploaded_at || new Date().toISOString(),
        order: img.order !== undefined ? img.order : index // Preserve or add order value
      };
    });

    // Filter out any images with empty URLs
    const validImages = sortedImages.filter(img => {
      const url = typeof img === 'string' ? img : img.image_url;
      return !!url;
    });

    if (validImages.length < sortedImages.length) {
      console.log(`Filtered out ${sortedImages.length - validImages.length} images with empty URLs`);
    }

    // Sort images by uploaded_at date
    validImages.sort((a, b) => {
      const dateA = new Date(a.uploaded_at || 0);
      const dateB = new Date(b.uploaded_at || 0);
      return dateA - dateB;
    });

    // Debug output for sorted images
    console.log('Property images after sorting:', validImages);

    // Group images by type
    const groupedImages = validImages.reduce((acc, image) => {
      // Make sure we have a valid type
      const type = image.image_type || 'exterior';
      if (!acc[type]) {acc[type] = [];}
      acc[type].push(image);
      return acc;
    }, {});

    // Debug output for grouped images
    console.log('Property images after grouping by type:', groupedImages);

    // Define category order and labels
    const categoryOrder = ['exterior', 'interior', 'floorplan', 'other'];
    const categoryLabels = {
      'exterior': 'Exterior Images',
      'interior': 'Interior Images',
      'floorplan': 'Floor Plans',
      'other': 'Other Images'
    };

    // Create the final structure
    const organizedImages = categoryOrder
      .filter(category => groupedImages[category] && groupedImages[category].length > 0)
      .map(category => ({
        category,
        label: categoryLabels[category],
        images: groupedImages[category]
      }));

    // Debug output for final organized structure
    console.log('Final organized property images by category:', organizedImages);

    return organizedImages;
  };

  // Handle image upload
  const handleImagesChange = async (newImages, imageType = 'exterior') => {
    if(submitting||stockDraft.pending||imagesBusyRef.current){return;}
    imagesBusyRef.current=true;setImagesBusy(true);
    try {
      console.log(`Processing ${newImages.length} new property images of type: ${imageType}`);

      const uploadPromises = newImages.map(async (file) => {
        // If it's already a URL string, return it as is with type
        if (typeof file === 'string') {
          console.log('Existing image URL:', file);
          return {
            image_url: file,
            image_type: imageType,
            uploaded_at: new Date().toISOString(),
            order: 9999 // Will be updated after all images are processed
          };
        }

        // If it's a File object or has a name property, upload it
        if (file instanceof File || file.name) {
          console.log(`Uploading new ${imageType} image:`, file.name);
          const result = await saveImage(file, {
            bucket: STORAGE_BUCKETS.IMAGES,
            folder: BUCKET_FOLDERS[STORAGE_BUCKETS.IMAGES].PROPERTIES
          });

          if (!result.success) {
            console.error('Failed to upload property image:', result.error);
            throw new Error(result.error || 'Failed to upload image');
          }

          console.log('Property image uploaded successfully:', result.url);
          return {
            image_url: result.url,
            image_type: imageType,
            uploaded_at: new Date().toISOString(),
            order: 9999 // Will be updated after all images are processed
          };
        }

        console.error('Invalid file object:', file);
        throw new Error('Invalid file object: must be a File or URL string');
      });

      const uploadedImages = await Promise.all(uploadPromises);
      console.log('All property images processed successfully:', uploadedImages);

      // Update form data with new image objects
      setFormData(prev => {
        // Convert existing images to object format if they're just strings
        const convertedExistingImages = (prev.images || []).map((img, index) =>
          typeof img === 'string' 
            ? { image_url: img, image_type: 'exterior', uploaded_at: new Date().toISOString(), order: index }
            : { ...img, order: img.order !== undefined ? img.order : index }
        );

        // Assign order values to new images, continuing from the highest existing order
        const highestOrder = convertedExistingImages.length > 0 
          ? Math.max(...convertedExistingImages.map(img => img.order || 0))
          : -1;

        const newImagesWithOrder = uploadedImages.map((img, idx) => ({
          ...img,
          order: highestOrder + idx + 1
        }));

        // Combine and sort all images by order
        const allImages = [...convertedExistingImages, ...newImagesWithOrder]
          .sort((a, b) => (a.order || 0) - (b.order || 0));

        return {
          ...prev,
          images: allImages
        };
      });

      toast.success(`${uploadedImages.length} ${imageType} images uploaded successfully`);
    } catch (error) {
      console.error('Error uploading property images:', error);
      toast.error(error.message || 'Failed to upload images');
    } finally {imagesBusyRef.current=false;setImagesBusy(false);}
  };

  // Handle image removal
  const handleRemoveImage = async (index) => {
    if(submitting||stockDraft.pending||imagesBusyRef.current){return;}
    imagesBusyRef.current=true;setImagesBusy(true);
    try {
      const imageToRemove = formData.images[index];
      console.log('Removing property image:', imageToRemove);

      // Get the image URL (handle both string and object formats)
      const imageUrl = typeof imageToRemove === 'string' 
        ? imageToRemove
        : imageToRemove.image_url;

      if (imageUrl) {
        const legacyMarker = '/storage/v1/object/public/';
        let bucket = '';
        let filePath = '';

        if (imageUrl.includes(legacyMarker)) {
          const remainder = imageUrl.split(legacyMarker)[1]?.split('?')[0] || '';
          const separatorIndex = remainder.indexOf('/');
          if (separatorIndex > 0) {
            bucket = decodeURIComponent(remainder.slice(0, separatorIndex));
            filePath = decodeURIComponent(remainder.slice(separatorIndex + 1));
          }
        } else {
          try {
            const parsedUrl = new URL(imageUrl, window.location.origin);
            const match = parsedUrl.pathname.match(/^\/storage\/([^/]+)\/(.+)$/);
            if (match) {
              bucket = decodeURIComponent(match[1]);
              filePath = decodeURIComponent(match[2]);
            }
          } catch (parseError) {
            console.error('Failed to parse property image URL:', parseError);
          }
        }

        if (!bucket || !filePath) {
          console.error('Invalid property image URL format:', imageUrl);
          throw new Error('Invalid image URL format');
        }

        console.log('Deleting property image file:', { bucket, path: filePath });

        const { success, error } = await deleteFile(bucket, filePath);
        if (!success) {
          const status = Number(error?.status || error?.statusCode || 0);
          const message = error?.message || '';
          const alreadyMissing = status === 404 || /not found|does not exist/i.test(message);
          if (!alreadyMissing) {
            console.error('Failed to delete property image file:', error);
            throw new Error(message || 'Failed to delete image');
          }
          console.warn('Property image file is already missing; removing its property reference.', { bucket, path: filePath });
        }

        const updatedImages = formData.images.filter((_, i) => i !== index);
        setFormData(prev => ({
          ...prev,
          images: updatedImages
        }));

        toast.success('Property image removed successfully');
      }
    } catch (error) {
      console.error('Error removing property image:', error);
      toast.error(error.message || 'Failed to remove image');
    } finally {imagesBusyRef.current=false;setImagesBusy(false);}
  };

  // Handle image reorganization
  const handleReorderImages = (event) => {
    const { active, over } = event;

    if (active.id !== over.id) {
      setFormData(prev => {
        const oldIndex = parseInt(active.id);
        const newIndex = parseInt(over.id);

        // Create a deep copy of the previous images array
        const newImages = [...prev.images].map(img =>
          typeof img === 'string' ? img : {...img}
        );

        // Perform the array move operation
        const reorderedImages = arrayMove(newImages, oldIndex, newIndex);

        // Update order values after reordering
        reorderedImages.forEach((img, idx) => {
          if (typeof img !== 'string') {
            img.order = idx;
          }
        });

        // Return updated form data
        return {
          ...prev,
          images: reorderedImages
        };
      });

      toast.success('Image order updated');
    }
  };

  // Move an image to a different category
  const handleChangeImageCategory = (imageIndex, newCategory) => {
    setFormData(prev => {
      const updatedImages = [...prev.images];

      // If the image is a string, convert it to an object
      if (typeof updatedImages[imageIndex] === 'string') {
        updatedImages[imageIndex] = {
          image_url: updatedImages[imageIndex],
          image_type: newCategory,
          uploaded_at: new Date().toISOString(),
          order: imageIndex // Add order value
        };
      } else {
        // Otherwise just update the image_type, preserving order
        updatedImages[imageIndex] = {
          ...updatedImages[imageIndex],
          image_type: newCategory,
          // Preserve existing order or set it to the index
          order: updatedImages[imageIndex].order !== undefined ? updatedImages[imageIndex].order : imageIndex
        };
      }

      // Re-sort images by their order value
      const sortedImages = [...updatedImages].sort((a, b) => {
        const orderA = typeof a === 'string' ? 9999 : (a.order || 9999);
        const orderB = typeof b === 'string' ? 9999 : (b.order || 9999);
        return orderA - orderB;
      });

      return {
        ...prev,
        images: sortedImages
      };
    });

    toast.success(`Image moved to ${newCategory} category`);
  };

  // Sortable Image Component
  const SortableImage = ({ image, index, onRemove, isEditMode }) => {
    const [showCategoryMenu, setShowCategoryMenu] = useState(false);
    const menuRef = useRef(null);
    const imageUrl = typeof image === 'string' ? image : image.image_url;
    const imageType = typeof image === 'string' ? 'exterior' : (image.image_type || 'exterior');

    // Extract useSortable hook - ensure it's called unconditionally
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
      id: index.toString()
    });

    // Close menu when clicking outside
    useEffect(() => {
      const handleClickOutside = (event) => {
        if (menuRef.current && !menuRef.current.contains(event.target)) {
          setShowCategoryMenu(false);
        }
      };

      if (showCategoryMenu) {
        document.addEventListener('mousedown', handleClickOutside);
      }

      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }, [showCategoryMenu]);

    const style = {
      transform: CSS.Transform.toString(transform),
      transition,
    };

    const categoryOptions = [
      { value: 'exterior', label: 'Exterior' },
      { value: 'interior', label: 'Interior' },
      { value: 'floorplan', label: 'Floor Plan' },
      { value: 'other', label: 'Other' }
    ];

    return (
      <div
        ref={setNodeRef}
        style={style}
        className="relative group aspect-square overflow-hidden rounded-lg border border-gray-200"
      >
        <img
          src={propertyImageDisplayUrl(imageUrl, {tenantId: getActiveTenantId()}) || undefined}
          alt={`Property image ${index + 1}`}
          className="w-full h-full object-cover"
        />
        {isEditMode && (
          <>
            <div
              {...attributes}
              {...listeners}
              className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-10 cursor-move flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <div className="text-white p-2 bg-black bg-opacity-50 rounded-full">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
                </svg>
              </div>
            </div>

            {/* Delete button */}
            <button
              type="button"
              onClick={() => onRemove(index)}
              className="absolute top-2 right-2 bg-red-500 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            {/* Category button */}
            <div className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity" ref={menuRef}>
              <button
                type="button"
                onClick={() => setShowCategoryMenu(!showCategoryMenu)}
                className="bg-blue-500 text-white rounded-full p-1"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16m-7 6h7" />
                </svg>
              </button>

              {showCategoryMenu && (
                <div className="absolute bottom-8 right-0 bg-white rounded-md shadow-lg p-2 z-10 w-40">
                  <p className="text-xs font-medium text-gray-500 mb-1 px-2">Move to category:</p>
                  {categoryOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      disabled={imageType === option.value}
                      onClick={() => {
                        handleChangeImageCategory(index, option.value);
                        setShowCategoryMenu(false);
                      }}
                      className={`w-full text-left px-2 py-1 text-sm rounded ${
                        imageType === option.value 
                          ? 'bg-gray-100 text-gray-400 cursor-default'
                          : 'hover:bg-blue-50 text-gray-700'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  // Handle form submission
  const handleSubmit = async (e) => {
    e.preventDefault();
    if(imagesBusyRef.current){return;}
    try {
      setSubmitting(true);
      setError(null);

      const rentalValues={...formData.rentalvalues};
      // The visible category control owns the selection when editing a legacy
      // document; do not resend a hidden older spelling alongside that choice.
      delete rentalValues.listingcategory;
      // Prepare the data for database
      const propertyData = {
        ...formData,
        // Ensure all required fields are present and properly formatted
        name: formData.name?.trim(),
        address: formData.address?.trim(),
        country_code: normalizePropertyCountry(formData.country_code),
        bank_name: formData.bank_name?.trim(),
        bank_branch: formData.bank_branch?.trim(),
        bank_account_number: formData.bank_account_number?.trim(),
        propertytype: formData.propertytype,
        status: formData.status,
        rentalvalues: {
          ...rentalValues,
          listingCategory: normalizeListingCategory(formData.rentalvalues.listingCategory),
          rent: parseFloat(formData.rentalvalues.rent) || 0,
          deposit: parseFloat(formData.rentalvalues.deposit) || 0,
        },
        squarefeet: formData.squarefeet ? parseInt(formData.squarefeet) : null,
        yearbuilt: formData.yearbuilt ? parseInt(formData.yearbuilt) : null,
        availablefrom: formData.availablefrom,
        description: formData.description?.trim() || '',
        checklistitems: Array.isArray(formData.checklistitems) ? formData.checklistitems : [],
        amenities: Array.isArray(formData.amenities) ? formData.amenities : [],
        images: Array.isArray(formData.images) ? formData.images : [],
        unitconfiguration: formData.unitconfiguration?.trim() || '',
        electricity_rate: formData.electricity_rate ? parseFloat(formData.electricity_rate) : null,
        water_rate: formData.water_rate ? parseFloat(formData.water_rate) : null,
        latitude: propertyCoordinates?.lat != null ? Number(propertyCoordinates.lat) : null,
        longitude: propertyCoordinates?.lng != null ? Number(propertyCoordinates.lng) : null,
        updatedat: new Date().toISOString()
      };

      // Only add createdat for new properties
      if (!id) {
        propertyData.createdat = new Date().toISOString();
      }

      let result;
      if (id) {
        // Update existing property
        result = await updateData('properties', id, propertyData);
      } else {
        // Create new property
        result = await stockDraft.create(propertyData);
        if(result.stale){return;}
        if(result.prepared){
          toast.success('Property details saved. Review your subscription to start management.');
          navigate('/dashboard/subscription');
          return;
        }
      }

      if (result.error) {
        console.error('Error saving property:', result.error);
        setError(result.error.message || 'Failed to save property');
        toast.error('Failed to save property');
        return;
      }

      if (id) {
        const normalizedFixedUtilities = fixedUtilities
          .map((item) => ({
            utilityType: String(item.utilityType || '').trim(),
            fixedAmount: Number(item.fixedAmount)
          }))
          .filter((item) => item.utilityType && Number.isFinite(item.fixedAmount) && item.fixedAmount > 0);

        const fixedUtilityResult = await savePropertyFixedUtilities(id, normalizedFixedUtilities);
        if (fixedUtilityResult.error) {
          throw fixedUtilityResult.error;
        }
      }

      toast.success(`Property ${id ? 'updated' : 'created'} successfully!`);
      if(privateHome&&entry?.find){
        const key=selectionKey(user.id,activeTenantId);
        const created=Array.isArray(result.data)?result.data[0]:result.data;
        saveSelection(key,{property:created?.id,broker:readSelection(key).broker});
      }
      navigate(privateHome?(entry?.find?entry.destination:'/dashboard/enquiries'):'/dashboard/properties');
    } catch (err) {
      console.error('Error saving property:', err);
      setError(err.message || 'Failed to save property');
      toast.error('Failed to save property');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="text-lg">Loading property data...</div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold mb-6">
        {isEditMode ? 'Edit Property' : 'Add New Property'}
      </h1>

      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded relative mb-6" role="alert">
          <strong className="font-bold">Error!</strong>
          <span className="block sm:inline ml-2">{error}</span>
          {error.includes(':') && (
            <ul className="list-disc ml-8 mt-2">
              {error.split(':')[1].split(',').map((err, index) => (
                <li key={index} className="text-sm">{err.trim()}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {stockDraft.pending && <p role="status" className="mb-4 rounded-lg bg-blue-50 p-4 text-blue-900">Your submitted details are retained. Retry the save to confirm preparation before making changes.</p>}
      <form onSubmit={handleSubmit} className="bg-white rounded-lg shadow p-6">
        <fieldset disabled={submitting || stockDraft.pending || imagesBusy} className={stockDraft.pending ? "pointer-events-none" : undefined}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Basic Information */}
          <div>
            <h2 className="text-lg font-medium mb-4">Basic Information</h2>

            <FormInput
              label="Property Name"
              id="name"
              name="name"
              value={formData.name}
              onChange={handleInputChange}
              placeholder="e.g., KRE Athurugiriya"
              required
            />

            <FormInput
              label="Address"
              id="address"
              name="address"
              value={formData.address}
              onChange={handleInputChange}
              placeholder="Full property address"
              required
            />

            <div className="mb-4">
              <label htmlFor="country_code" className="block text-sm font-medium text-gray-700 mb-1">Country *</label>
              <select id="country_code" name="country_code" value={formData.country_code}
                onChange={handleInputChange} required
                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500">
                <option value="">Select country</option>
                {PROPERTY_COUNTRIES.filter(country=>country.code!=='BN'||formData.country_code==='BN').sort((a, b) => a.name.localeCompare(b.name)).map(country => (
                  <option key={country.code} value={country.code}>{country.name} ({country.code})</option>
                ))}
              </select>
            </div>

            {/* Banking Details Section */}
            <div className="mt-6">
              <h3 className="text-md font-medium mb-4">Banking Details</h3>

              <FormInput
                label="Bank Name"
                id="bank_name"
                name="bank_name"
                value={formData.bank_name}
                onChange={handleInputChange}
                placeholder="e.g., Commercial Bank"
                required
              />

              <FormInput
                label="Bank Branch"
                id="bank_branch"
                name="bank_branch"
                value={formData.bank_branch}
                onChange={handleInputChange}
                placeholder="e.g., Athurugiriya"
                required
              />

              <FormInput
                label="Account Number"
                id="bank_account_number"
                name="bank_account_number"
                value={formData.bank_account_number}
                onChange={handleInputChange}
                placeholder="e.g., 1234567890"
                required
              />
            </div>

            <div className="mb-4">
              <label htmlFor="listingCategory" className="block text-sm font-medium text-gray-700 mb-1">Website category *</label>
              <select id="listingCategory" name="listingCategory" value={formData.rentalvalues.listingCategory||''}
                onChange={handleRentalValueChange} required
                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500">
                <option value="">Choose a website category</option>
                {LISTING_CATEGORIES.map(category=><option key={category.code} value={category.code}>{category.label}</option>)}
              </select>
              <p className="text-sm text-gray-500 mt-1">This determines where available, publicly listed properties appear. Commercial browsing includes shops, retail, offices and workspaces.</p>
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Property Type
              </label>
              <select
                id="propertytype"
                name="propertytype"
                value={formData.propertytype}
                onChange={handlePropertyTypeChange}
                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500"
                required
              >
                <option value="">Select Property Type</option>
                <option value={PROPERTY_TYPES.APARTMENT}>Apartment Complex</option>
                <option value={PROPERTY_TYPES.HOUSE}>House</option>
                <option value={PROPERTY_TYPES.CONDO}>Condominium</option>
                <option value={PROPERTY_TYPES.COMMERCIAL}>Commercial</option>
                <option value={PROPERTY_TYPES.LAND}>Land</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-4 mb-4">
              <FormInput
                label="Monthly Rent"
                id="rent"
                name="rent"
                type="number"
                value={formData.rentalvalues.rent}
                onChange={handleRentalValueChange}
                placeholder="0.00"
                required
              />

              <FormInput
                label="Security Deposit"
                id="deposit"
                name="deposit"
                type="number"
                value={formData.rentalvalues.deposit}
                onChange={handleRentalValueChange}
                placeholder="0.00"
                required
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Property Availability
              </label>
              <PropertyAvailability
                status={formData.status}
                availableFrom={formData.availablefrom}
                onStatusChange={handleStatusChange}
                onDateChange={handleAvailableFromChange}
              />
              {canKeepPrivate&&<label className="mt-3 flex items-start gap-2">
                <input data-private-home type="checkbox" className="mt-1" checked={privateHome}
                  disabled={!!stockDraft.pending} onChange={event=>handleStatusChange(event.target.checked?'inactive':'active')}/>
                {document.documentElement.lang.startsWith('si')?'තැරැව්කරුවෙකුට භාර දීමට නිවස පෞද්ගලිකව තබන්න. ඔබ අනුමත කළ පසු පමණක් විස්තර පළ වේ.':
                  'Keep this home private for a broker. It stays off the public site until you approve publication.'}
              </label>}
            </div>
          </div>

          {/* Additional Information */}
          <div>
            <h2 className="text-lg font-medium mb-4">Additional Information</h2>

            {formData.propertytype !== PROPERTY_TYPES.APARTMENT && (
              <div className="mb-4">
                <FormInput
                  label="Unit Configuration"
                  id="unitconfiguration"
                  name="unitconfiguration"
                  value={formData.unitconfiguration}
                  onChange={handleInputChange}
                  placeholder="e.g., 4+2 units"
                />
              </div>
            )}

            <div className="mb-4">
              <FormInput
                label="Square Feet"
                id="squarefeet"
                name="squarefeet"
                type="number"
                value={formData.squarefeet}
                onChange={handleInputChange}
                placeholder="e.g., 1200"
              />
            </div>

            {/* Utility Rates */}
            <div className="mb-4">
              <h3 className="text-md font-medium text-gray-700 mb-3">Utility Rates</h3>
              <div className="grid grid-cols-2 gap-4">
                <FormInput
                  label="Electricity Rate (per unit)"
                  id="electricity_rate"
                  name="electricity_rate"
                  type="number"
                  step="0.01"
                  value={formData.electricity_rate}
                  onChange={handleInputChange}
                  placeholder="e.g., 32.50"
                />

                <FormInput
                  label="Water Rate (per unit)"
                  id="water_rate"
                  name="water_rate"
                  type="number"
                  step="0.01"
                  value={formData.water_rate}
                  onChange={handleInputChange}
                  placeholder="e.g., 45.00"
                />
              </div>
              <p className="mt-1 text-sm text-gray-500">
                These rates will be used for utility billing calculations.
              </p>
            </div>

            {isEditMode && (
              <div className="mb-4 rounded-md border border-blue-100 bg-blue-50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-md font-medium text-blue-950">Recurring Fixed Utilities</h3>
                    <p className="mt-1 text-sm text-blue-800">
                      Add property-specific monthly charges such as fixed water, garbage, or shared services.
                      They are added to each monthly draft for this property.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addFixedUtility}
                    className="rounded-md border border-blue-300 bg-white px-3 py-2 text-sm text-blue-700"
                  >
                    Add fixed utility
                  </button>
                </div>

                <div className="mt-4 space-y-3">
                  {fixedUtilities.length === 0 && (
                    <p className="text-sm text-blue-700">No recurring fixed utilities configured.</p>
                  )}
                  {fixedUtilities.map((item, index) => (
                    <div key={index} className="grid grid-cols-1 gap-3 rounded-md border bg-white p-3 sm:grid-cols-[1fr_180px_auto]">
                      <FormInput
                        label="Utility type"
                        id={`fixed_utility_type_${index}`}
                        name={`fixed_utility_type_${index}`}
                        value={item.utilityType}
                        onChange={(event) => updateFixedUtility(index, 'utilityType', event.target.value)}
                        placeholder="e.g., water"
                      />
                      <FormInput
                        label="Monthly amount"
                        id={`fixed_utility_amount_${index}`}
                        name={`fixed_utility_amount_${index}`}
                        type="number"
                        step="0.01"
                        value={item.fixedAmount}
                        onChange={(event) => updateFixedUtility(index, 'fixedAmount', event.target.value)}
                        placeholder="0.00"
                      />
                      <div className="flex items-end">
                        <button
                          type="button"
                          onClick={() => removeFixedUtility(index)}
                          className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-4">
              <FormInput
                label="Year Built"
                id="yearbuilt"
                name="yearbuilt"
                type="number"
                value={formData.yearbuilt}
                onChange={handleInputChange}
                placeholder="e.g., 2020"
              />
            </div>

            {/* Checklist Items */}
            <div className="mt-6">
              <h2 className="text-lg font-medium mb-4">Checklist Items</h2>
              <p className="text-gray-500 mb-4">
                Add items to be checked during property inspections, move-in/move-out, etc.
              </p>
              <DynamicList
                label=""
                items={formData.checklistitems}
                onChange={handleChecklistItemsChange}
                placeholder="Add new checklist item (e.g., 'Check plumbing')"
              />
            </div>

            {/* Amenities */}
            <div className="mt-6">
              <h2 className="text-lg font-medium mb-4">Amenities</h2>
              <PropertyAmenities
                selectedAmenities={formData.amenities}
                onChange={handleAmenitiesChange}
              />
            </div>
          </div>
        </div>

        {/* Description */}
        <div className="mt-6">
          <h2 className="text-lg font-medium mb-4">Description</h2>

          <FormTextarea
            label="Property Description"
            id="description"
            name="description"
            value={formData.description}
            onChange={handleInputChange}
            placeholder="Detailed description of the property"
            rows={4}
          />
        </div>

        {/* Images */}
        <div className="mb-6">
          <h3 className="text-lg font-medium mb-2">Property Images</h3>
          {isEditMode && (
            <div className="bg-blue-50 border border-blue-200 rounded-md p-3 mb-4">
              <h4 className="text-blue-700 font-medium mb-1">Image Management Options:</h4>
              <ul className="text-sm text-blue-700 list-disc ml-5 space-y-1">
                <li>Drag and drop images to reorder them</li>
                <li>Click the trash icon to delete an image</li>
                <li>Use the menu icon (bottom right of image) to move an image to a different category</li>
              </ul>
            </div>
          )}
          <div className="mb-4">
            {organizeImagesByCategory(formData.images || []).map((category) => (
              <div key={category.category} className="mb-6">
                <h4 className="text-md font-medium mb-2">{category.label} ({category.images.length})</h4>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleReorderImages}
                >
                  <SortableContext
                    items={category.images.map((_, index) => index.toString())}
                    strategy={rectSortingStrategy}
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {category.images.map((image, _index) => {
                        const imageUrl = typeof image === 'string' ? image : image.image_url;
                        const imageIndex = formData.images.findIndex(img => {
                          if (typeof img === 'string') {return img === imageUrl;}
                          return img.image_url === imageUrl;
                        });

                        return (
                          <SortableImage
                            key={imageIndex}
                            image={image}
                            index={imageIndex}
                            onRemove={handleRemoveImage}
                            isEditMode={isEditMode}
                          />
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>
              </div>
            ))}
          </div>

          <div className="mb-4">
            <h4 className="text-md font-medium mb-2">Upload Images</h4>
            <ImageUpload
              onImagesChange={handleImagesChange}
              maxImages={20}
              initialImages={[]}
              showTypeSelector={true}
            />
          </div>
        </div>

        {/* Location */}
        <div className="mt-6">
          <h2 className="text-lg font-medium mb-4">Property Location</h2>

          <PropertyMap
            address={formData.address}
            coordinates={propertyCoordinates}
            onCoordinatesChange={handleCoordinatesChange}
          />
        </div>

        {/* Form Actions */}
        </fieldset>
        <div className="mt-8 flex justify-end space-x-3">
          <button
            type="button"
            onClick={() => navigate('/dashboard/properties')}
            className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
            disabled={submitting || imagesBusy}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
            disabled={submitting || imagesBusy}
          >
            {imagesBusy ? 'Updating images...' : submitting ? 'Saving...' : stockDraft.pending ? 'Retry save' : isEditMode ? 'Update Property' : 'Add Property'}
          </button>
        </div>
      </form>

      {isEditMode && canEditInvoiceMaster && <PropertyInvoiceBilling propertyId={id} />}
      {/* Property Units Section (only for apartment type properties) */}
      {isEditMode && formData.propertytype === PROPERTY_TYPES.APARTMENT && (
        <PropertyUnits propertyId={id} propertyType={formData.propertytype} />
      )}
    </div>
  );
};

const ScopedPropertyForm=()=>{
  const {user,activeTenantId}=useAuth();const {id}=useParams();
  // Switching between ordinary and broker setup must start from the right saved draft.
  const options=new URLSearchParams(useLocation().search);
  const privateSearch=options.get('country')==='LK'&&options.get('private')==='1'&&brokerEntry(options)?.find;
  return <PropertyForm key={`${user?.id}:${activeTenantId}:${id||(privateSearch?'broker-LK':'new')}`} />;
};
export default ScopedPropertyForm;
