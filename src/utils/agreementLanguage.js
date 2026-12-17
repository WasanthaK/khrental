export const agreementLanguages = ['English', 'Sinhala', 'Tamil', 'Malay', 'Spanish', 'French'];
const locales = { Sinhala: 'si-LK', Tamil: 'ta-LK', Malay: 'ms-BN' };
export const agreementLocale = language => Object.hasOwn(locales, language) ? locales[language] : null;

// Some Chromium builds silently fall back to English for si-LK. Use
// Gregorian month names consistently, including on clients with limited ICU.
const monthNames = {
  'si-LK': 'ජනවාරි පෙබරවාරි මාර්තු අප්‍රේල් මැයි ජූනි ජූලි අගෝස්තු සැප්තැම්බර් ඔක්තෝබර් නොවැම්බර් දෙසැම්බර්'.split(' '),
  'ta-LK': 'ஜனவரி பெப்ரவரி மார்ச் ஏப்ரல் மே ஜூன் ஜூலை ஆகஸ்ட் செப்டெம்பர் ஒக்டோபர் நவம்பர் டிசம்பர்'.split(' '),
  'ms-BN': 'Januari Februari Mac April Mei Jun Julai Ogos September Oktober November Disember'.split(' ')
};
export function agreementCalendarDate(date, locale, utc) {
  if (!Object.hasOwn(monthNames, locale)) {return null;}
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = monthNames[locale][utc ? date.getUTCMonth() : date.getMonth()];
  const day = utc ? date.getUTCDate() : date.getDate();
  return locale === 'si-LK' ? [year, month, day].join(' ') : [day, month, year].join(' ');
}

const ms = ['sifar','satu','dua','tiga','empat','lima','enam','tujuh','lapan','sembilan','sepuluh','sebelas'];
function malay(n) {
  if (n < 12) {return ms[n];}
  if (n < 20) {return ms[n-10] + ' belas';}
  for (const [scale, name] of [[1e15,'kuadrilion'],[1e12,'trilion'],[1e9,'bilion'],[1e6,'juta'],[1000,'ribu'],[100,'ratus'],[10,'puluh']]) {
    if (n < scale) {continue;}
    const q = Math.floor(n / scale);
    const prefix = q === 1 && scale <= 1000 ? 'se' : malay(q) + ' ';
    return prefix + name + (n % scale ? ' ' + malay(n % scale) : '');
  }
}

// Standalone and connecting forms differ before a remainder.
const si = {
  small: 'බිංදුව එක දෙක තුන හතර පහ හය හත අට නවය දහය එකොළහ දොළහ දහතුන දහහතර පහළොව දහසය දහහත දහඅට දහනවය'.split(' '),
  tens: '0 1 විස්ස තිහ හතළිහ පනහ හැට හැත්තෑව අසූව අනූව'.split(' '),
  link: '0 1 විසි තිස් හතළිස් පනස් හැට හැත්තෑ අසූ අනූ'.split(' '),
  hundreds: '0 සියය දෙසීය තුන්සීය හාරසීය පන්සීය හයසීය හත්සීය අටසීය නවසීය'.split(' '),
  hundredsLink: '0 එකසිය දෙසිය තුන්සිය හාරසිය පන්සිය හයසිය හත්සිය අටසිය නවසිය'.split(' '),
  scales: [[1e7,'කෝටි'],[1e5,'ලක්ෂ'],[1000,'දහස්']]
};
const ta = {
  small: 'பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து பதினொன்று பன்னிரண்டு பதின்மூன்று பதினான்கு பதினைந்து பதினாறு பதினேழு பதினெட்டு பத்தொன்பது'.split(' '),
  tens: '0 1 இருபது முப்பது நாற்பது ஐம்பது அறுபது எழுபது எண்பது தொண்ணூறு'.split(' '),
  link: '0 1 இருபத்து முப்பத்து நாற்பத்து ஐம்பத்து அறுபத்து எழுபத்து எண்பத்து தொண்ணூற்று'.split(' '),
  hundreds: '0 நூறு இருநூறு முந்நூறு நானூறு ஐந்நூறு அறுநூறு எழுநூறு எண்ணூறு தொள்ளாயிரம்'.split(' '),
  hundredsLink: '0 நூற்று இருநூற்று முந்நூற்று நானூற்று ஐந்நூற்று அறுநூற்று எழுநூற்று எண்ணூற்று தொள்ளாயிரத்து'.split(' '),
  scales: [[1e7,'கோடி','கோடியே'],[1e5,'இலட்சம்','இலட்சத்து'],[1000,'ஆயிரம்','ஆயிரத்து']]
};

function rupeeWords(n, words) {
  if (n < 20) {return words.small[n];}
  for (const [scale, name, connector] of words.scales) {
    if (n < scale) {continue;}
    const q = Math.floor(n / scale);
    const rest = n % scale;
    if (words === si) {
      if (scale === 1000) {
        const stem = q === 1 ? '' : q === 2 ? 'දෙ' : q === 3 ? 'තුන්' :
          q % 10 === 0 ? si.link[q / 10] : rupeeWords(q, si) + ' ';
        return stem + (rest ? 'දහස් ' + rupeeWords(rest, si) : 'දහස');
      }
      const count = q === 1 ? (rest ? '' : 'යක්') : ' ' + rupeeWords(q, si);
      return name + count + (rest ? ' ' + rupeeWords(rest, si) : '');
    }
    const prefix = q === 1 && scale === 1000 ? '' : q === 1 ? 'ஒரு ' : rupeeWords(q, ta) + ' ';
    return prefix + (rest ? connector + ' ' + rupeeWords(rest, ta) : name);
  }
  const hundreds = n >= 100;
  const scale = hundreds ? 100 : 10;
  const digit = Math.floor(n / scale);
  if (!(n % scale)) {return (hundreds ? words.hundreds : words.tens)[digit];}
  return (hundreds ? words.hundredsLink : words.link)[digit] + ' ' + rupeeWords(n % scale, words);
}

// Use only the already-validated figure. No parsing of free text or FX conversion.
export function translatedAmount(amount, currency, language) {
  if (!amount?.words || !agreementLocale(language)) {return amount?.words;}
  const [whole, cents] = amount.figure.replaceAll(',', '').split('.').map(Number);
  if (currency === 'BND' && language === 'Malay') {
    const phrase = malay(whole) + ' dolar Brunei' + (cents ? ' dan ' + malay(cents) + ' sen' : '');
    return phrase[0].toUpperCase() + phrase.slice(1);
  }
  if (currency === 'LKR' && language === 'Tamil') {
    return rupeeWords(whole, ta) + ' இலங்கை ரூபாய்' + (cents ? ' மற்றும் ' + rupeeWords(cents, ta) + ' சதம்' : '');
  }
  if (currency === 'LKR' && language === 'Sinhala') {
    return 'ශ්‍රී ලංකා රුපියල් ' + rupeeWords(whole, si) + (cents ? ' සහ ශත ' + rupeeWords(cents, si) : '');
  }
  return amount.words;
}
