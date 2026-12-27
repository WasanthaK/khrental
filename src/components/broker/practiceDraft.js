import {initialLeaseAnswers,leaseDraft} from '../../utils/leaseDraft.js';

// Only the fictional terms in this walkthrough. No owner bank details or real addresses.
export function practiceDraft({rent,deposit,limit}) {
  const rule=limit===null?'No fixed repair limit. Follow the agreed repair terms.':
    'For one repair including parts and labour the renter pays up to and including Rs. '+limit+
    '. Above that total, the owner pays for normal wear and the renter pays for damage they caused. Both may agree a different split for one repair.';
  const source={
    property:{name:'Lake Road',address:'Sample home, Nugegoda',country_code:'LK'},unit:{unitnumber:'2'},
    accounts:[{key:'property',label:'owner account shared privately'}],
    rentee:{name:'Ravi',permanent_address:'Example address, Colombo'},
    terms:{currency:'LKR',monthlyRent:rent,depositAmount:deposit,paymentDueDay:1,feesAmount:0,
      startDate:'2027-01-01',endDate:'2027-12-31',paymentMethods:'Bank transfer',
      utilities:'Ravi pays the agreed utility bills. Maya remains responsible for arranging repairs.',
      additionalTerms:rule+' Both sign and Maya confirms the deposit and first rent before keys. Upload a transfer or deposit slip per payment.',
      noticePeriod:'One month in writing.'},
    saved:{landlord:'Maya',landlordAddress:'Example address, Kandy',capacity:'owner',account:'property'}
  };
  return leaseDraft(source,initialLeaseAnswers(source));
}
