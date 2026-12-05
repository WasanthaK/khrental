// Localized static pages include their interface copy. Listing titles and other
// owner-supplied fields stay in the language in which the owner wrote them.
const source = document.getElementById('market-copy');
const messages = source ? JSON.parse(source.textContent) : {};
export const hasMarketCopy = Boolean(source);
export const translate = key => messages[key] ?? key;
