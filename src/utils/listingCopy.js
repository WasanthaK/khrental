// The owner checklist and the broker's private proposal use the same rules.
// Preserve local scripts, joiners and punctuation in the actual published text.
export const cleanListingText=value=>String(value??'').normalize('NFC').trim().replace(/\s+/gu,' ');
const key=text=>cleanListingText(text).toLowerCase().replace(/[\u200b-\u200d]/gu,'').replace(/[.!…]+$/u,'').trim();
const genericTitles=new Set([
  'home for rent','commercial space for rent','land for rent','shop or retail space for rent',
  'office or workspace for rent','කුලියට නිවසක්','නිවසක් කුලියට','නිවස කුලියට',
  'வாடகைக்கு வீடு','வீடு வாடகைக்கு'
].map(key));
const countries=new Set(['sri lanka','srilanka','lk','ශ්‍රී ලංකාව','ශ්‍රී ලංකා','ශ්‍රීලංකාව','இலங்கை'].map(key));
const meaningful=text=>/\p{L}/u.test(text)&&!text.includes('@')&&!/(?:https?:\/\/|www\.)/iu.test(text)
  &&!/(?:\d[\s().+-]*){9}/u.test(text);
const valid=(text,placeholders)=>{
  const value=key(text);
  return meaningful(value)&&!placeholders.has(value);
};
export const hasListingTitle=text=>valid(text,genericTitles);
export const hasListingArea=text=>valid(text,countries);
