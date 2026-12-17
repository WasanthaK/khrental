import { agreementPdfText, needsShaping } from '../utils/agreementPdfText.js';
import {sanitizeHtml} from '../utils/sanitizeHtml.js';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { platform as platformClient } from './platformClient';
import { toast } from 'react-hot-toast';
import { STORAGE_BUCKETS, BUCKET_FOLDERS } from './fileService';
import { alignedTextX, readBlockTextAlignment, wrapCellText, agreementPrintLayout, startsPrintSection } from '../utils/documentFormatting';
import { agreementAmount, draftCurrency } from '../utils/agreementCurrency.js';
import { EVIA_SIGNATURE_ANCHORS } from '../utils/documentUtils';
import { buildStorageUrl, downloadTenantFile, listTenantFiles, uploadTenantFile } from './storageApiService';

// The standard PDF fonts lack the Indian rupee glyph. Keep the currency and
// amount legible in the PDF while retaining the original agreement in storage.
const pdfCurrencyText = value => String(value)
  .replace(/₹(?=\d)/gu, 'INR ')
  .replaceAll('₹', 'INR');

/**
 * Simple HTML to structured content parser
 * @param {string} html - HTML content
 * @returns {Array} - Array of structured content objects
 */
const parseHtmlContent = (html) => {
  const cleanHtml = pdfCurrencyText(sanitizeHtml(html));

  // Create an array to store content pieces in the order they appear
  const contentPieces = [];

  try {
    // Attempt DOM-based parsing first
    const tempDiv = new DOMParser().parseFromString(cleanHtml, 'text/html').body;

    const extractInlineRuns = (element, inherited = {}) => {
      const runs = [];

      const visit = (node, marks) => {
        if (node.nodeType === Node.TEXT_NODE) {
          if (node.textContent) {
            runs.push({ text: node.textContent, ...marks });
          }
          return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) {return;}

        const tagName = node.tagName.toLowerCase();
        if (tagName === 'br') {
          runs.push({ text: '\n', ...marks });
          return;
        }

        const nextMarks = {
          ...marks,
          bold: marks.bold || tagName === 'strong' || tagName === 'b',
          italic: marks.italic || tagName === 'em' || tagName === 'i',
          underline: marks.underline || tagName === 'u'
        };

        Array.from(node.childNodes).forEach((child) => visit(child, nextMarks));
      };

      Array.from(element.childNodes).forEach((child) => visit(child, inherited));
      return runs.filter((run) => run.text !== '');
    };

    // Helper function to recursively process nodes
    const processNode = (node, listLevel = 0, listType = null, listCounter = 0) => {
      if (!node) {return { listCounter };}

      // Skip empty text nodes and comments
      if ((node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) ||
          node.nodeType === Node.COMMENT_NODE) {
        return { listCounter };
      }

      if (node.nodeType === Node.TEXT_NODE) {
        // Process text nodes that have content
        const text = node.textContent.trim();
        if (text && listLevel === 0) {
          contentPieces.push({
            type: 'paragraph',
            text: text
          });
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tagName = node.tagName.toLowerCase();

        // Handle headings
        if (tagName.match(/^h[1-6]$/)) {
          const level = parseInt(tagName.replace('h', ''));
          const runs = extractInlineRuns(node);
          contentPieces.push({
            type: 'heading',
            text: runs.map((run) => run.text).join('').trim(),
            runs,
            level: level,
            titleRule: node.nextElementSibling?.tagName === 'HR',
            alignment: readBlockTextAlignment(node)
          });
        }
        // Handle paragraphs
        else if (tagName === 'p') {
          const runs = extractInlineRuns(node);
          contentPieces.push({
            type: 'paragraph',
            text: runs.map((run) => run.text).join('').trim(),
            runs,
            alignment: readBlockTextAlignment(node)
          });
        }
        // Handle unordered lists
        else if (tagName === 'ul') {
          const newListLevel = listLevel + 1;
          for (let child of node.childNodes) {
            processNode(child, newListLevel, 'ul', 0);
          }
        }
        // Handle ordered lists
        else if (tagName === 'ol') {
          const newListLevel = listLevel + 1;
          let newCounter = 1;
          for (let child of node.childNodes) {
            const result = processNode(child, newListLevel, 'ol', newCounter);
            newCounter = result.listCounter;
          }
        }
        // Handle list items
        else if (tagName === 'li') {
          let prefix = '';
          if (listType === 'ul') {
            prefix = '• ';
          } else if (listType === 'ol') {
            prefix = `${listCounter}. `;
            listCounter++;
          }

          contentPieces.push({
            type: 'list-item',
            text: node.textContent.trim(),
            level: listLevel,
            prefix: prefix
          });

          return { listCounter };
        }
        // Handle tables
        else if (tagName === 'table') {
          const rows = [];
          const trElements = node.querySelectorAll('tr');

          trElements.forEach(tr => {
            const cells = [];
            const cellElements = tr.querySelectorAll('th, td');

            cellElements.forEach(cell => {
              // Extract formatting information
              const isBold = cell.querySelector('strong, b') !== null;
              const isItalic = cell.querySelector('i, em') !== null;

              cells.push({
                text: Array.from(cell.childNodes, child => {
                  if (child.nodeType === Node.TEXT_NODE) {return child.textContent;}
                  if (child.nodeName === 'BR') {return '\n';}
                  const value = extractInlineRuns(child).map(run => run.text).join('');
                  return child.nodeName === 'P' ? value + '\n' : value;
                }).join('').trim(),
                isHeader: cell.tagName.toLowerCase() === 'th',
                isBold: isBold || cell.tagName.toLowerCase() === 'th',
                isItalic: isItalic
              });
            });

            if (cells.length > 0) {
              rows.push(cells);
            }
          });

          if (rows.length > 0) {
            contentPieces.push({
              type: 'table',
              rows: rows
            });
          }
        }
        // Process other elements recursively
        else {
          for (let child of node.childNodes) {
            processNode(child, listLevel, listType, listCounter);
          }
        }
      }

      return { listCounter };
    };

    // Process DOM tree
    processNode(tempDiv);

  } catch (error) {
    // If DOM processing fails (e.g., server-side), fall back to regex
    console.warn('DOM processing failed, falling back to regex parsing:', error);

    // Extract headings
    const headingMatches = cleanHtml.match(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi) || [];
    headingMatches.forEach(match => {
      const headingText = match.replace(/<\/?[^>]+(>|$)/g, '').trim();
      const level = parseInt(match.match(/<h([1-6])/i)[1]);

      contentPieces.push({
        type: 'heading',
        text: headingText,
        level: level
      });
    });

    // Extract unordered lists
    const ulRegex = /<ul[^>]*>([\s\S]*?)<\/ul>/gi;
    let ulMatch;
    while ((ulMatch = ulRegex.exec(cleanHtml)) !== null) {
      const listHtml = ulMatch[1];
      const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch;

      while ((liMatch = liRegex.exec(listHtml)) !== null) {
        const itemText = liMatch[1]
          .replace(/<\/?[^>]+(>|$)/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();

        contentPieces.push({
          type: 'list-item',
          text: itemText,
          level: 1,
          prefix: '• '
        });
      }
    }

    // Extract ordered lists
    const olRegex = /<ol[^>]*>([\s\S]*?)<\/ol>/gi;
    let olMatch;
    while ((olMatch = olRegex.exec(cleanHtml)) !== null) {
      const listHtml = olMatch[1];
      const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch;
      let counter = 1;

      while ((liMatch = liRegex.exec(listHtml)) !== null) {
        const itemText = liMatch[1]
          .replace(/<\/?[^>]+(>|$)/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();

        contentPieces.push({
          type: 'list-item',
          text: itemText,
          level: 1,
          prefix: `${counter}. `
        });

        counter++;
      }
    }

    // Extract tables
    const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
    let tableMatch;
    while ((tableMatch = tableRegex.exec(cleanHtml)) !== null) {
      const tableHtml = tableMatch[0];
      const rows = [];

      // Extract rows
      const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
      let rowMatch;
      while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
        const cells = [];

        // Extract cells (both th and td)
        const cellRegex = /<(th|td)[^>]*>([\s\S]*?)<\/(th|td)>/gi;
        let cellMatch;
        while ((cellMatch = cellRegex.exec(rowMatch[0])) !== null) {
          const isHeader = cellMatch[1].toLowerCase() === 'th';
          const cellHtml = cellMatch[2];

          // Check for formatting
          const isBold = /<(strong|b)[^>]*>/.test(cellHtml);
          const isItalic = /<(em|i)[^>]*>/.test(cellHtml);

          const cellText = cellHtml
            .replace(/<\/?[^>]+(>|$)/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/\s+/g, ' ')
            .trim();

          cells.push({
            text: cellText,
            isHeader,
            isBold: isBold || isHeader,
            isItalic
          });
        }

        if (cells.length > 0) {
          rows.push(cells);
        }
      }

      if (rows.length > 0) {
        contentPieces.push({
          type: 'table',
          rows
        });
      }
    }

    // Extract paragraphs
    const paragraphMatches = cleanHtml.match(/<p[^>]*>(.*?)<\/p>/gi) || [];
    paragraphMatches.forEach(match => {
      const paragraphHtml = match.substring(match.indexOf('>') + 1, match.lastIndexOf('<'));

      // Check for formatting
      const isBold = /<(strong|b)[^>]*>/.test(paragraphHtml);
      const isItalic = /<(em|i)[^>]*>/.test(paragraphHtml);

      const paragraphText = paragraphHtml
        .replace(/<\/?[^>]+(>|$)/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();

      if (paragraphText.length > 0) {
        contentPieces.push({
          type: 'paragraph',
          text: paragraphText,
          isBold,
          isItalic
        });
      }
    });
  }

  // If we have no content, extract plain text as a fallback
  if (contentPieces.length === 0) {
    const allText = cleanHtml
      .replace(/<\/?[^>]+(>|$)/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();

    if (allText.length > 0) {
      contentPieces.push({
        type: 'paragraph',
        text: allText
      });
    }
  }

  return contentPieces;
};

/**
 * Saves a merged document by converting HTML directly to PDF
 * @param {string} content - HTML content of the document
 * @param {string} agreementId - ID of the agreement
 * @returns {Promise<string|null>} - URL of the saved document or null if save failed
 */
export const saveMergedDocument = async (content, agreementId, onDocumentText, language) => {
  try {
    console.log('Saving merged document for agreement:', agreementId);

    if (!content) {
      throw new Error('Document content is empty');
    }

    // Check if content is actually HTML and not a URL
    const isHtmlContent = content && (
      content.trim().startsWith('<') || 
      content.includes('<!DOCTYPE') || 
      content.includes('<html') ||
      content.includes('<body') ||
      content.includes('<div') ||
      content.includes('<p')
    );

    if (!isHtmlContent) {
      console.log('Content appears to be a URL, not HTML content');
      // If it's already a URL, just return it
      if (content.startsWith('http')) {
        return content;
      }
      throw new Error('Invalid content format - not HTML and not a URL');
    }

    console.log('Converting content to PDF format...');

    // Get agreement data to ensure we have all required merge fields
    const { data: agreement, error: agreementError } = await platformClient
      .from('agreements')
      .select(`
        *,
        property:propertyid(name, address, country_code),
        unit:unitid(unitnumber, description, floor, bedrooms, bathrooms, rentalvalues),
        rentee:renteeid(name, email, national_id)
      `)
      .eq('id', agreementId)
      .single();

    if (agreementError) {
      console.warn('Could not fetch agreement data for merge fields:', agreementError);
    } else {
      console.log('Fetched agreement data for document generation:', {
        hasProperty: !!agreement.property,
        hasUnit: !!agreement.unit,
        unitNumber: agreement.unit?.unitnumber || 'None',
        hasRentee: !!agreement.rentee,
        renteeInfo: agreement.rentee ? `${agreement.rentee.name} (${agreement.rentee.email})` : 'None',
        hasRentalValues: agreement.unit?.rentalvalues ? 'Yes' : 'No'
      });
    }

    // Parse HTML content
    const parsedContent = parseHtmlContent(content);

    // Create a new PDF document
    const pdfDoc = await PDFDocument.create();

    const { formal, pageSize, margin } = agreementPrintLayout(parsedContent);
    const helveticaFont = await pdfDoc.embedFont(formal ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(formal ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(formal ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique);
    const helveticaBoldOblique = await pdfDoc.embedFont(formal ? StandardFonts.TimesRomanBoldItalic : StandardFonts.HelveticaBoldOblique);
    let page = pdfDoc.addPage(pageSize);
    const { width, height } = page.getSize();

    // Starting position for content
    let y = height - margin;
    const labels = {
      Sinhala: ['කුලී ගිවිසුම', 'ගිවිසුම් අංකය', 'සකස් කළ දිනය', 'දේපළ', 'කුලීකරු', 'කාලය', 'මාසික කුලිය', 'ඇප තැන්පතුව'],
      Tamil: ['வாடகை ஒப்பந்தம்', 'ஒப்பந்த எண்', 'தயாரித்த தேதி', 'சொத்து', 'வாடகைதாரர்', 'காலம்', 'மாத வாடகை', 'பிணை வைப்பு'],
      Malay: ['Perjanjian Sewa', 'ID perjanjian', 'Dijana', 'Hartanah', 'Penyewa', 'Tempoh', 'Sewa bulanan', 'Deposit cagaran']
    };
    const local = Object.hasOwn(labels, language) ? labels[language] : null;
    const { draw, measure, finish, shaped } = await agreementPdfText(pdfDoc, [
      content, local?.[0], agreement?.property?.name, agreement?.unit?.unitnumber, agreement?.unit?.name,
      agreement?.rentee?.name, ...parsedContent.map(item => item.text)
    ].join(' '));
    const lineHeight = shaped ? 20 : formal ? 17 : 14;
    const paragraphSpacing = formal ? 8 : 10;
    const headingSpacing = formal ? 12 : 20;

    // An authored title and preamble already identify a formal instrument.
    if (!formal) {
      // Add title
      draw(page, local?.[0] || 'Rental Agreement', {
        x: local ? (width - measure(helveticaBold, local[0], 20)) / 2 : width / 2 - 80,
        y: y,
        size: local ? 20 : 24,
        font: helveticaBold
      });
      y -= 30;

      // Add agreement ID
      draw(page, `${local?.[1] || 'Agreement ID'}: ${agreementId}`, {
        x: margin,
        y: y,
        size: 12,
        font: helveticaBold
      });
      y -= lineHeight + 5;

      // Add timestamp
      draw(page, `${local?.[2] || 'Generated'}: ${local ? new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : new Date().toLocaleString()}`, {
        x: margin,
        y: y,
        size: 10,
        font: helveticaFont
      });
      y -= lineHeight + 10;

      // Extract important agreement details if available
      if (agreement) {
        // Add essential agreement info box
        const infoBoxY = y;
        const infoBoxHeight = 100;

        // Draw info box border
        page.drawRectangle({
          x: margin,
          y: infoBoxY,
          width: width - (margin * 2),
          height: -infoBoxHeight,
          borderColor: rgb(0.8, 0.8, 0.8),
          borderWidth: 1
        });

        // Property & Unit info
        draw(page, local?.[3] || 'Property:', {
          x: margin + 10,
          y: infoBoxY - 20,
          size: 10,
          font: helveticaBold
        });

        const propertyName = String(agreement.property?.name || 'N/A');
        const unitName = String(agreement.unit?.unitnumber || agreement.unit?.name || '');

        const propertyText = unitName ? `${propertyName}, ${local ? '' : 'Unit '}${unitName}` : propertyName;

        draw(page, propertyText, {
          x: margin + 120,
          y: infoBoxY - 20,
          size: 10,
          font: helveticaFont
        });

        // Tenant info
        draw(page, local?.[4] || 'Tenant:', {
          x: margin + 10,
          y: infoBoxY - 40,
          size: 10,
          font: helveticaBold
        });

        draw(page, String(agreement.rentee?.name || 'N/A'), {
          x: margin + 120,
          y: infoBoxY - 40,
          size: 10,
          font: helveticaFont
        });

        // Date range
        draw(page, local?.[5] || 'Period:', {
          x: margin + 10,
          y: infoBoxY - 60,
          size: 10,
          font: helveticaBold
        });

        const startDate = agreement.startdate ? new Date(agreement.startdate).toLocaleDateString() : 'N/A';
        const endDate = agreement.enddate ? new Date(agreement.enddate).toLocaleDateString() : 'N/A';

        draw(page, local ? [agreement.startdate, agreement.enddate].map(value => String(value || '-').slice(0, 10)).join(' – ') : `${startDate} to ${endDate}`, {
          x: margin + 120,
          y: infoBoxY - 60,
          size: 10,
          font: helveticaFont
        });

        // Monthly Rent and Security Deposit - highlight these as they were missing
        draw(page, local?.[6] || 'Monthly Rent:', {
          x: margin + 10,
          y: infoBoxY - 80,
          size: 10,
          font: helveticaBold
        });

        const terms = typeof agreement.terms === 'string' ? JSON.parse(agreement.terms) : agreement.terms;
        const editable = !agreement.status || ['draft', 'review'].includes(agreement.status);
        const currency = draftCurrency(terms, editable ? agreement.property : null);
        const displayAmount = value => {
          const formatted = agreementAmount(value, currency);
          return formatted?.amount || formatted?.figure || 'Not specified';
        };
        const monthlyRent = displayAmount(terms?.monthlyRent ?? agreement.rentamount);

        draw(page, monthlyRent, {
          x: margin + 120,
          y: infoBoxY - 80,
          size: 10,
          font: helveticaBold,
          color: rgb(0.2, 0.2, 0.8) // Blue for emphasis
        });

        // Security deposit on same line, but right side
        draw(page, local?.[7] || 'Security Deposit:', {
          x: width - margin - 200,
          y: infoBoxY - 80,
          size: 10,
          font: helveticaBold
        });

        const securityDeposit = displayAmount(terms?.depositAmount ?? agreement.depositamount);

        draw(page, securityDeposit, {
          x: width - margin - 90,
          y: infoBoxY - 80,
          size: 10,
          font: helveticaBold,
          color: rgb(0.2, 0.2, 0.8) // Blue for emphasis
        });

        // Update y position after info box
        y = infoBoxY - infoBoxHeight - (shaped ? 32 : 20);
      } else {
        y -= headingSpacing;
      }
    }

    const fontForRun = (run, fallbackBold = false) => {
      const bold = Boolean(run?.bold || fallbackBold);
      const italic = Boolean(run?.italic);
      if (bold && italic) {return helveticaBoldOblique;}
      if (bold) {return helveticaBold;}
      if (italic) {return helveticaOblique;}
      return helveticaFont;
    };

    const drawRichTextBlock = (runs, {
      fontSize = 12,
      alignment = 'left',
      fallbackBold = false,
      afterSpacing = paragraphSpacing
    } = {}) => {
      const maxWidth = width - (margin * 2);
      const tokens = [];

      for (const run of (runs || [])) {
        const parts = String(run.text || '').split(/(\n|\s+)/);
        for (const part of parts) {
          if (!part) {continue;}
          const widthOf = value => measure(fontForRun(run, fallbackBold), value, fontSize);
          if (formal && part.trim() && widthOf(part) > maxWidth) {
            for (const fragment of wrapCellText(part, maxWidth, widthOf)) {
              tokens.push({ ...run, text: fragment });
            }
          } else {
            tokens.push({ ...run, text: part });
          }
        }
      }

      const lines = [];
      let current = [];
      let currentWidth = 0;

      const pushLine = () => {
        lines.push({ tokens: current, width: currentWidth });
        current = [];
        currentWidth = 0;
      };

      for (const token of tokens) {
        if (token.text === '\n') {
          pushLine();
          continue;
        }

        const font = fontForRun(token, fallbackBold);
        const tokenWidth = measure(font, token.text, fontSize);

        if (current.length > 0 && currentWidth + tokenWidth > maxWidth && token.text.trim()) {
          pushLine();
        }

        // Wrap by word but write each continuous style as one PDF text object.
        // Word-by-word draws split even a single signature label into several
        // independently positioned fragments and allocate a font alias per word.
        const previous = current.at(-1);
        if (previous && previous.font === font && (!token.text.trim() || needsShaping(previous.text) === needsShaping(token.text)) && Boolean(previous.underline) === Boolean(token.underline)) {
          previous.text += token.text;
          previous.width += tokenWidth;
        } else {
          current.push({ ...token, font, width: tokenWidth });
        }
        currentWidth += tokenWidth;
      }

      if (current.length > 0 || lines.length === 0) {pushLine();}

      const leading = shaped ? Math.max(lineHeight, fontSize * 1.6) : lineHeight;
      const blockHeight = (lines.length - 1) * leading;
      if (formal && blockHeight <= 7 * leading && y - blockHeight < margin) {
        page = pdfDoc.addPage(pageSize);
        y = height - margin;
      }
      for (const line of lines) {
        if (y < margin) {
          page = pdfDoc.addPage(pageSize);
          y = height - margin;
        }

        let x = alignedTextX({
          alignment,
          margin,
          pageWidth: width,
          textWidth: line.width
        });

        onDocumentText?.(line.tokens.map(token => token.text).join(''));
        for (const token of line.tokens) {
          draw(page, token.text, {
            x,
            y,
            size: fontSize,
            font: token.font
          });

          if (token.underline && token.text.trim()) {
            page.drawLine({
              start: { x, y: y - 1.5 },
              end: { x: x + token.width, y: y - 1.5 },
              thickness: 0.7,
              color: rgb(0, 0, 0)
            });
          }

          x += token.width;
        }

        y -= leading;
      }

      y -= afterSpacing;
    };

    // Helper function to add text with wrapping
    const addWrappedText = (text, fontSize, isHeading = false, alignment = 'left') => {
      const font = isHeading ? helveticaBold : helveticaFont;
      const maxWidth = width - (margin * 2);
      const drawLine = (value) => {
        onDocumentText?.(value);
        const lineWidth = measure(font, value, fontSize);
        draw(page, value, {
          x: alignedTextX({ alignment, margin, pageWidth: width, textWidth: lineWidth }),
          y,
          size: fontSize,
          font
        });
      };

      // Ensure text is a string
      const textStr = String(text || '');
      const words = textStr.split(' ');

      let currentLine = '';

      words.forEach(word => {
        const potentialLine = currentLine ? `${currentLine} ${word}` : word;
        const potentialWidth = measure(font, potentialLine, fontSize);

        if (potentialWidth <= maxWidth) {
          currentLine = potentialLine;
        } else {
          // Draw current line and start a new one
          drawLine(currentLine);

          y -= lineHeight;
          currentLine = word;

          // Add a new page if we're near the bottom
          if (y < margin) {
            page = pdfDoc.addPage(pageSize);
            y = height - margin;
          }
        }
      });

      // Draw remaining text
      if (currentLine) {
        drawLine(currentLine);

        y -= isHeading ? (lineHeight + headingSpacing) : (lineHeight + paragraphSpacing);
      }
    };

    // Evia locates the signature at the marker. Keep its space in the source
    // document; ordinary paragraph spacing is not enough for the provider stamp.
    const isSignatureMarker = (item) => Object.values(EVIA_SIGNATURE_ANCHORS)
      .some(anchor => String(item?.text || '').includes(anchor));
    const signatureSpace = 100;
    parsedContent.forEach((item, index) => {
      const signatureMarker = isSignatureMarker(item);
      const nextItem = parsedContent.slice(index + 1).find(next => next.text?.trim() || next.type === 'table');
      const keepSignatureHeading = item.type === 'heading' && isSignatureMarker(nextItem);
      const pair = (shaped || formal) && signatureMarker && isSignatureMarker(nextItem);
      const reserve = pair ? 360 : signatureMarker || keepSignatureHeading ? signatureSpace + 80
        : formal && item.type === 'paragraph' ? 0 : 100;
      if ((formal && startsPrintSection(item) && y < height - margin) || y < margin + reserve) {
        page = pdfDoc.addPage(pageSize);
        y = height - margin;
      }

      if (signatureMarker) {y -= 20;}

      if (item.type === 'heading') {
        const fontSize = formal ? (item.level === 1 ? 17 : item.level === 2 ? 15 : 13)
          : item.level === 1 ? 18 : (item.level === 2 ? 16 : 14);
        if (Array.isArray(item.runs) && item.runs.length > 0) {
          drawRichTextBlock(item.runs, {
            fontSize,
            alignment: item.alignment,
            fallbackBold: true,
            afterSpacing: headingSpacing
          });
        } else {
          addWrappedText(item.text, fontSize, true, item.alignment);
        }
      } else if (item.type === 'paragraph') {
        if (Array.isArray(item.runs) && item.runs.length > 0) {
          drawRichTextBlock(item.runs, {
            fontSize: 12,
            alignment: item.alignment,
            afterSpacing: paragraphSpacing
          });
        } else {
          addWrappedText(item.text, 12, false, item.alignment);
        }
      } else if (item.type === 'list-item') {
        // Calculate indentation based on list level
        const indentation = margin + (item.level * 20);
        const fontSize = 12;

        // Draw the bullet or number prefix - ensure it's a string
        draw(page, String(item.prefix || '• '), {
          x: indentation - 15,
          y: y,
          size: fontSize,
          font: helveticaBold
        });

        // Add the list item text with proper wrapping
        const maxWidth = width - (indentation + 20) - margin;
        // Ensure text is a string
        const itemText = String(item.text || '');
        const words = itemText.split(' ');
        let currentLine = '';
        let firstLine = true;

        words.forEach(word => {
          const potentialLine = currentLine ? `${currentLine} ${word}` : word;
          const potentialWidth = measure(helveticaFont, potentialLine, fontSize);

          if (potentialWidth <= maxWidth) {
            currentLine = potentialLine;
          } else {
            // Draw current line and start a new one
            onDocumentText?.(currentLine);
            draw(page, currentLine, {
              x: firstLine ? indentation : indentation + 10,
              y: y,
              size: fontSize,
              font: helveticaFont
            });

            y -= lineHeight;
            currentLine = word;
            firstLine = false;

            // Add a new page if we're near the bottom
            if (y < margin) {
              page = pdfDoc.addPage(pageSize);
              y = height - margin;
            }
          }
        });

        // Draw remaining text
        if (currentLine) {
          onDocumentText?.(currentLine);
          draw(page, currentLine, {
            x: firstLine ? indentation : indentation + 10,
            y: y,
            size: fontSize,
            font: helveticaFont
          });

          y -= lineHeight + (paragraphSpacing / 2); // less spacing for list items
        }
      } else if (item.type === 'table') {
        const columns = Math.max(...item.rows.map(row => row.length));
        const tableWidth = width - margin * 2;
        const padding = 6;
        const size = 10;
        const leading = shaped ? 17 : 13;
        const widths = Array(columns).fill(tableWidth / columns);
        if (columns === 2) {
          // Leave the longer details column room on key/value tables.
          const labelWidth = Math.max(...item.rows.map(row => measure(helveticaBold,
            row[0].text.replace(/\s+/g, ' '), size
          ))) + padding * 2 + 2;
          widths[0] = Math.min(widths[0], Math.max(tableWidth * 0.32, labelWidth));
          widths[1] = tableWidth - widths[0];
        }
        const rows = item.rows.map(row => {
          const cells = row.map((cell, i) => {
            const font = fontForRun({ bold: cell.isBold, italic: cell.isItalic });
            const lines = wrapCellText(cell.text, widths[i] - padding * 2 - 2,
              text => measure(font, text, size));
            return { lines, font };
          });
          return { cells, count: Math.max(...cells.map(cell => cell.lines.length)) };
        });
        const rowHeight = count => count * leading + padding * 2;
        const header = item.rows[0].some(cell => cell.isHeader) ? rows[0] : null;
        const drawRow = (row, offset, count) => {
          const boxHeight = rowHeight(count);
          let x = margin;
          widths.forEach((cellWidth, i) => {
            page.drawRectangle({
              x, y: y - boxHeight, width: cellWidth, height: boxHeight,
              borderColor: rgb(0.58, 0.62, 0.68), borderWidth: 0.5,
              ...(row === header ? { color: rgb(0.93, 0.95, 0.97) } : {})
            });
            const cell = row.cells[i];
            cell?.lines.slice(offset, offset + count).forEach((text, j) => {
              if (!text) {return;}
              onDocumentText?.(text);
              draw(page, text, { x: x + padding, y: y - padding - size - j * leading, size, font: cell.font });
            });
            x += cellWidth;
          });
          y -= boxHeight;
        };
        const fullHeight = height - margin * 2;
        const repeatHeader = header && rowHeight(header.count) + rowHeight(1) <= fullHeight;
        const newTablePage = (withHeader) => {
          page = pdfDoc.addPage([width, height]);
          y = height - margin;
          if (withHeader && repeatHeader) {drawRow(header, 0, header.count);}
        };
        // Keep an ordinary table together when possible, otherwise paginate
        // by whole rows. A single oversized row continues on subsequent pages.
        const total = rows.reduce((sum, row) => sum + rowHeight(row.count), 0);
        const firstPair = rowHeight(rows[0].count) + (header && rows[1] ? rowHeight(rows[1].count) : 0);
        // Long translated tables can make an otherwise usable first page nearly empty.
        const keepWhole = total <= fullHeight && !(shaped && y - margin > fullHeight / 2);
        if ((keepWhole ? total : Math.min(firstPair, fullHeight)) > y - margin) {
          newTablePage(false);
        }
        for (const row of rows) {
          const usable = fullHeight - (row !== header && repeatHeader ? rowHeight(header.count) : 0);
          if (rowHeight(row.count) <= usable && rowHeight(row.count) > y - margin) {
            newTablePage(row !== header);
          }
          let offset = 0;
          while (offset < row.count) {
            if (y - margin < rowHeight(1)) {newTablePage(row !== header);}
            const count = Math.min(row.count - offset, Math.floor((y - margin - padding * 2) / leading));
            drawRow(row, offset, count);
            offset += count;
          }
        }
        y -= 15;
      }
      if (signatureMarker) {y -= signatureSpace;}
    });

    // Number every page once, after pagination. `page` above is the LAST page.
    const pageCount = pdfDoc.getPageCount();
    for (let i = 0; i < pageCount; i++) {
        const currentPage = pdfDoc.getPage(i);
        const { width } = currentPage.getSize();
        const label = local ? `${i + 1} / ${pageCount}` : `Page ${i + 1} of ${pageCount}`;
        currentPage.drawText(label, {
          x: (width - helveticaFont.widthOfTextAtSize(label, 10)) / 2,
          y: 30,
          size: 10,
          font: helveticaFont
        });
    }

    await finish();
    // Save the PDF to bytes
    const pdfBytes = await pdfDoc.save();

    // Convert to a blob for upload
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

    // Define the file path in storage
    const fileName = `final_agreement_${Date.now()}.pdf`;
    const agreementFolder = `agreements/${agreementId}`;
    const filePath = `${agreementFolder}/${fileName}`;

    console.log('Uploading PDF to storage path:', filePath);

    try {
      const uploaded = await uploadTenantFile({
        bucket: STORAGE_BUCKETS.FILES,
        path: filePath,
        file: pdfBlob
      });
      const storedPath = uploaded?.path || filePath;
      const publicUrl = uploaded?.url || buildStorageUrl(STORAGE_BUCKETS.FILES, storedPath);

      console.log('PDF uploaded successfully:', { path: storedPath });
      console.log('Document storage URL generated:', publicUrl);

      return publicUrl;
    } catch (error) {
      console.error('Error saving merged document:', error);
      toast.error('Error saving document: ' + (error.message || 'Unknown error'));
      throw error;
    }
  } catch (error) {
    console.error('Error saving merged document:', error);
    toast.error('Error saving document: ' + (error.message || 'Unknown error'));
    throw error;
  }
};

/**
 * Converts a DOCX file to PDF
 * @param {string} agreementId - ID of the agreement
 * @returns {Promise<Blob|null>} - PDF blob or null if conversion failed
 */
export const convertDocxToPdf = async (agreementId) => {
  try {
    console.log('Converting DOCX to PDF for agreement:', agreementId);

    if (!agreementId) {
      throw new Error('Agreement ID is required for PDF conversion');
    }

    // Define the path to the DOCX file in storage
    const docxPath = `${BUCKET_FOLDERS[STORAGE_BUCKETS.FILES].AGREEMENTS}/${agreementId}/final_agreement.docx`;
    console.log('Downloading DOCX from storage path:', docxPath);

    // List files in directory to debug any issues
    try {
      const fileData = await listTenantFiles({
        bucket: STORAGE_BUCKETS.FILES,
        path: `${BUCKET_FOLDERS[STORAGE_BUCKETS.FILES].AGREEMENTS}/${agreementId}`
      });
      console.log('Files available in directory:', fileData);
    } catch (fileError) {
      console.error('Error listing files in directory:', fileError);
    }

    // Download the DOCX file from tenant-scoped storage
    const docxData = await downloadTenantFile({
      bucket: STORAGE_BUCKETS.FILES,
      path: docxPath
    });

    // Validate the downloaded data
    if (!docxData || docxData.size === 0) {
      console.error('Downloaded DOCX file is empty or null');
      throw new Error('DOCX file is empty or could not be downloaded');
    }

    console.log('DOCX file downloaded successfully, size:', docxData.size);

    // Create a new PDF document
    // Note: In a browser environment, full DOCX to PDF conversion is limited
    // This creates a simple PDF with basic information
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([600, 800]);

    // Add title to the PDF
    page.drawText('Rental Agreement', {
      x: 50,
      y: 750,
      size: 24
    });

    // Add agreement ID to the PDF
    page.drawText(`Agreement ID: ${agreementId}`, {
      x: 50,
      y: 720,
      size: 12
    });

    // Add timestamp
    page.drawText(`Generated: ${new Date().toLocaleString()}`, {
      x: 50,
      y: 690,
      size: 10
    });

    // Add note about document
    page.drawText('The complete agreement is available in DOCX format.', {
      x: 50,
      y: 660,
      size: 12
    });

    // Add a tenant-scoped link to the original DOCX
    const docxUrl = buildStorageUrl(STORAGE_BUCKETS.FILES, docxPath);

    if (docxUrl) {
      page.drawText('Original document link:', {
        x: 50,
        y: 630,
        size: 10
      });

      page.drawText(docxUrl, {
        x: 50,
        y: 610,
        size: 8,
        color: rgb(0, 0, 1) // Blue text for the link
      });
    }

    // Save the PDF to bytes
    const pdfBytes = await pdfDoc.save();

    // Convert to a blob for upload
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

    console.log('PDF generated successfully');

    // Return the PDF blob
    return pdfBlob;
  } catch (error) {
    // Handle and log any errors
    console.error('Error converting DOCX to PDF:', error);
    toast.error(`PDF generation failed: ${error.message}`);
    return null;
  }
};

/**
 * Generates a PDF for an agreement
 * @param {Object} formData - The agreement form data
 * @returns {Promise<string|null>} - URL of the generated PDF or null if generation failed
 */
export const generatePdf = async (formData) => {
  try {
    console.log('Generating PDF for agreement:', formData.id || 'new agreement');

    if (!formData || !formData.content) {
      console.warn('Agreement content is missing, attempting to use processed content');
    }

    // First save the document as DOCX
    const content = formData.content || 'Agreement content not available';
    const agreementId = formData.id || `temp_${Date.now()}`;

    // Save the content as DOCX
    const docxUrl = await saveMergedDocument(content, agreementId);

    if (!docxUrl) {
      throw new Error('Failed to save document as DOCX');
    }

    // Convert DOCX to PDF
    const pdfBlob = await convertDocxToPdf(agreementId);

    if (!pdfBlob) {
      throw new Error('Failed to convert document to PDF');
    }

    // Define the PDF file path in storage
    const pdfPath = `${BUCKET_FOLDERS[STORAGE_BUCKETS.FILES].AGREEMENTS}/${agreementId}/final_agreement.pdf`;

    // Upload PDF through the explicit tenant-scoped storage API
    const uploadedPdf = await uploadTenantFile({
      bucket: STORAGE_BUCKETS.FILES,
      path: pdfPath,
      file: pdfBlob
    });
    const storedPdfPath = uploadedPdf?.path || pdfPath;
    const pdfUrl = uploadedPdf?.url || buildStorageUrl(STORAGE_BUCKETS.FILES, storedPdfPath);
    console.log('PDF generated and uploaded successfully:', pdfUrl);

    return pdfUrl;
  } catch (error) {
    console.error('Error generating PDF:', error);
    toast.error(`PDF generation failed: ${error.message}`);
    return null;
  }
};

function processHtmlContent(content) {
  if (!content) {return [];}

  console.log('Processing HTML content for document generation');

  const contentPieces = [];
  let remainingContent = content;

  // Process tables first to avoid interference with other elements
  const tableParts = remainingContent.match(/<table[^>]*>([\s\S]*?)<\/table>/gi);
  if (tableParts && tableParts.length > 0) {
    for (let i = 0; i < tableParts.length; i++) {
      const tablePart = tableParts[i];
      // Remove the table from the content to process other elements
      remainingContent = remainingContent.replace(tablePart, '{{TABLE_PLACEHOLDER_' + i + '}}');

      // Extract rows
      const rows = [];
      const rowMatch = tablePart.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
      if (rowMatch) {
        for (const row of rowMatch) {
          const cells = [];
          // Extract cells
          const cellMatch = row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi);
          if (cellMatch) {
            for (const cell of cellMatch) {
              // Clean cell content of HTML tags but preserve formatting
              let cellContent = cell.replace(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/i, '$1');

              // Convert basic HTML formatting to DOCX formatting
              const isBold = /<strong>|<b>/i.test(cellContent);
              const isItalic = /<em>|<i>/i.test(cellContent);

              // Clean all HTML tags
              cellContent = cellContent.replace(/<[^>]*>/g, '');
              // Decode HTML entities
              cellContent = cellContent.replace(/&nbsp;/g, ' ')
                                      .replace(/&amp;/g, '&')
                                      .replace(/&lt;/g, '<')
                                      .replace(/&gt;/g, '>')
                                      .replace(/&quot;/g, '"')
                                      .replace(/&#39;/g, "'");

              cells.push({
                text: cellContent.trim(),
                bold: isBold,
                italic: isItalic
              });
            }
          }
          rows.push({ cells });
        }
      }
      contentPieces.push({
        type: 'table',
        rows
      });
    }
  }

  // Process headings
  const headingMatches = remainingContent.match(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi);
  if (headingMatches) {
    for (const match of headingMatches) {
      const level = parseInt(match.match(/<h([1-6])/i)[1], 10);
      let text = match.replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/i, '$1');

      // Clean HTML tags
      text = text.replace(/<[^>]*>/g, '');
      // Decode HTML entities
      text = text.replace(/&nbsp;/g, ' ')
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&#39;/g, "'");

      contentPieces.push({
        type: 'heading',
        text: text.trim(),
        level
      });
      remainingContent = remainingContent.replace(match, '');
    }
  }

  // Process paragraphs
  const paragraphMatches = remainingContent.match(/<p[^>]*>(.*?)<\/p>/gi);
  if (paragraphMatches) {
    for (const match of paragraphMatches) {
      let text = match.replace(/<p[^>]*>(.*?)<\/p>/i, '$1');

      // Extract formatting
      const isBold = /<strong>|<b>/i.test(text);
      const isItalic = /<em>|<i>/i.test(text);

      // Clean HTML tags
      text = text.replace(/<[^>]*>/g, '');
      // Decode HTML entities
      text = text.replace(/&nbsp;/g, ' ')
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&#39;/g, "'");

      // Check if this is a table placeholder
      const tablePlaceholder = text.match(/{{TABLE_PLACEHOLDER_(\d+)}}/);
      if (tablePlaceholder) {
        // Table already processed, skip
        continue;
      }

      contentPieces.push({
        type: 'paragraph',
        text: text.trim(),
        bold: isBold,
        italic: isItalic
      });
      remainingContent = remainingContent.replace(match, '');
    }
  }

  // Process lists
  const listTypes = [
    { type: 'unordered', regex: /<ul[^>]*>([\s\S]*?)<\/ul>/gi },
    { type: 'ordered', regex: /<ol[^>]*>([\s\S]*?)<\/ol>/gi }
  ];

  for (const listType of listTypes) {
    const listMatches = remainingContent.match(listType.regex);
    if (listMatches) {
      for (const match of listMatches) {
        const itemMatches = match.match(/<li[^>]*>([\s\S]*?)<\/li>/gi);
        if (itemMatches) {
          const items = [];
          for (const itemMatch of itemMatches) {
            let text = itemMatch.replace(/<li[^>]*>([\s\S]*?)<\/li>/i, '$1');

            // Extract formatting
            const isBold = /<strong>|<b>/i.test(text);
            const isItalic = /<em>|<i>/i.test(text);

            // Clean HTML tags
            text = text.replace(/<[^>]*>/g, '');
            // Decode HTML entities
            text = text.replace(/&nbsp;/g, ' ')
                      .replace(/&amp;/g, '&')
                      .replace(/&lt;/g, '<')
                      .replace(/&gt;/g, '>')
                      .replace(/&quot;/g, '"')
                      .replace(/&#39;/g, "'");

            items.push({
              text: text.trim(),
              bold: isBold,
              italic: isItalic
            });
          }

          contentPieces.push({
            type: listType.type + 'List',
            items
          });
        }
        remainingContent = remainingContent.replace(match, '');
      }
    }
  }

  // If there's still remaining content after processing all known elements,
  // add it as a simple paragraph (after cleaning)
  if (remainingContent.trim() !== '') {
    const cleanedText = remainingContent
      .replace(/<[^>]*>/g, '') // Remove any HTML tags
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

    if (cleanedText !== '') {
      contentPieces.push({
        type: 'paragraph',
        text: cleanedText
      });
    }
  }

  console.log(`Processed ${contentPieces.length} content pieces for document`);
  return contentPieces;
}

/**
 * Creates a document from HTML content (direct PDF generation)
 * @param {string} html - The HTML content to convert
 * @param {string} fileName - The name of the document file
 * @param {string} agreementId - The ID of the agreement
 * @returns {Promise<{success: boolean, url: string, error: any}>} - Result object with success status and file URL
 */
async function createDocument(html, fileName, agreementId) {
  try {
    console.log(`Creating document for agreement ${agreementId}`);

    // Process the HTML content into structured format
    const processedContent = processHtmlContent(html);

    // Create a new PDF document
    const pdfDoc = await PDFDocument.create();

    // Embed standard fonts
    const helveticaFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    // Add a page
    let page = pdfDoc.addPage([612, 792]); // US Letter size
    const { width, height } = page.getSize();
    const margin = 50;

    // Starting position for content
    let y = height - margin;
    const lineHeight = 14;
    const paragraphSpacing = 10;
    const headingSpacing = 20;

    // Add title
    page.drawText(fileName || 'Agreement Document', {
      x: width / 2 - 100,
      y: y,
      size: 20,
      font: helveticaBold
    });
    y -= 40;

    // Add timestamp
    page.drawText(`Generated: ${new Date().toLocaleString()}`, {
      x: margin,
      y: y,
      size: 10,
      font: helveticaFont
    });
    y -= lineHeight + 20;

    // Process content
    for (const piece of processedContent) {
      // Add a new page if we're near the bottom
      if (y < margin + 50) {
        page = pdfDoc.addPage([612, 792]);
        y = height - margin;
      }

      switch (piece.type) {
        case 'heading':
          {
const headingText = piece.text || '';
          const headingSize = piece.level === 1 ? 18 : (piece.level === 2 ? 16 : 14);

          page.drawText(headingText, {
            x: margin,
            y: y,
            size: headingSize,
            font: helveticaBold
          });

          y -= headingSize + headingSpacing;
          break;
}

        case 'paragraph':
          {
const paragraphText = piece.text || '';
          const font = piece.bold ? helveticaBold : (piece.italic ? helveticaOblique : helveticaFont);
          const fontSize = 12;

          // Simple word wrapping
          const words = paragraphText.split(' ');
          let line = '';
          const maxWidth = width - (margin * 2);

          for (const word of words) {
            const testLine = line ? line + ' ' + word : word;
            const lineWidth = font.widthOfTextAtSize(testLine, fontSize);

            if (lineWidth > maxWidth) {
              page.drawText(line, {
                x: margin,
                y: y,
                size: fontSize,
                font: font
              });

              line = word;
              y -= lineHeight;

              // Add a new page if needed
              if (y < margin) {
                page = pdfDoc.addPage([612, 792]);
                y = height - margin;
              }
            } else {
              line = testLine;
            }
          }

          // Draw remaining text
          if (line) {
            page.drawText(line, {
              x: margin,
              y: y,
              size: fontSize,
              font: font
            });
            y -= lineHeight + paragraphSpacing;
          }
          break;
}

        case 'unorderedList':
        case 'orderedList':
          {
const items = piece.items || [];
          const isOrdered = piece.type === 'orderedList';

          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const itemText = item.text || '';
            const itemFont = item.bold ? helveticaBold : (item.italic ? helveticaOblique : helveticaFont);
            const bulletOrNumber = isOrdered ? `${i + 1}. ` : '• ';

            // Draw bullet or number
            page.drawText(bulletOrNumber, {
              x: margin,
              y: y,
              size: 12,
              font: helveticaBold
            });

            // Calculate width of the bullet/number for text indentation
            const bulletWidth = helveticaBold.widthOfTextAtSize(bulletOrNumber, 12);

            // Simple word wrapping for list item text
            const words = itemText.split(' ');
            let line = '';
            const maxWidth = width - (margin * 2 + bulletWidth + 5);
            let firstLine = true;

            for (const word of words) {
              const testLine = line ? line + ' ' + word : word;
              const lineWidth = itemFont.widthOfTextAtSize(testLine, 12);

              if (lineWidth > maxWidth) {
                page.drawText(line, {
                  x: firstLine ? margin + bulletWidth + 5 : margin + bulletWidth + 15,
                  y: y,
                  size: 12,
                  font: itemFont
                });

                line = word;
                y -= lineHeight;
                firstLine = false;

                // Add a new page if needed
                if (y < margin) {
                  page = pdfDoc.addPage([612, 792]);
                  y = height - margin;
                }
              } else {
                line = testLine;
              }
            }

            // Draw remaining text
            if (line) {
              page.drawText(line, {
                x: firstLine ? margin + bulletWidth + 5 : margin + bulletWidth + 15,
                y: y,
                size: 12,
                font: itemFont
              });
              y -= lineHeight + 5;
            }
          }
          break;
}

        case 'table':
          {
const rows = piece.rows || [];
          if (rows.length === 0) {break;}

          // Calculate table dimensions
          const numCols = Math.max(...rows.map(row => (row.cells || []).length));
          if (numCols === 0) {break;}

          const colWidth = (width - margin * 2) / numCols;
          const rowHeight = 20;
          const tableHeight = rows.length * rowHeight;

          // Check if table fits on current page
          if (y - tableHeight < margin) {
            page = pdfDoc.addPage([612, 792]);
            y = height - margin;
          }

          // Draw table
          const tableX = margin;
          let tableY = y;

          // Draw table border
          page.drawRectangle({
            x: tableX,
            y: tableY,
            width: width - margin * 2,
            height: -tableHeight,
            borderColor: rgb(0, 0, 0),
            borderWidth: 1
          });

          // Draw rows
          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const cells = row.cells || [];

            // Draw row divider if not first row
            if (i > 0) {
              page.drawLine({
                start: { x: tableX, y: tableY - i * rowHeight },
                end: { x: tableX + width - margin * 2, y: tableY - i * rowHeight },
                thickness: 1,
                color: rgb(0, 0, 0)
              });
            }

            // Draw cells
            for (let j = 0; j < numCols && j < cells.length; j++) {
              const cell = cells[j];
              const cellText = cell.text || '';
              const cellFont = cell.bold ? helveticaBold : (cell.italic ? helveticaOblique : helveticaFont);

              // Draw column divider if not first column
              if (j > 0) {
                page.drawLine({
                  start: { x: tableX + j * colWidth, y: tableY },
                  end: { x: tableX + j * colWidth, y: tableY - tableHeight },
                  thickness: 1,
                  color: rgb(0, 0, 0)
                });
              }

              // Draw cell text (truncate if needed)
              const fontSize = 10;
              const maxWidth = colWidth - 6;
              const textWidth = cellFont.widthOfTextAtSize(cellText, fontSize);
              const displayText = textWidth > maxWidth
                ? cellText.substring(0, Math.floor(cellText.length * (maxWidth / textWidth) - 3)) + '...'
                : cellText;

              page.drawText(displayText, {
                x: tableX + j * colWidth + 3,
                y: tableY - i * rowHeight - rowHeight/2 + fontSize/2,
                size: fontSize,
                font: cellFont
              });
            }
          }

          y = tableY - tableHeight - 10;
          break;
}
      }
    }

    // Add page numbers
    for (let i = 0; i < pdfDoc.getPageCount(); i++) {
      const page = pdfDoc.getPage(i);
      const { width } = page.getSize();

      page.drawText(`Page ${i + 1} of ${pdfDoc.getPageCount()}`, {
        x: width / 2 - 40,
        y: 30,
        size: 10,
        font: helveticaFont
      });
    }

    // Save the PDF to bytes
    const pdfBytes = await pdfDoc.save();

    // Convert to a blob for upload
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

    // Generate a unique file name with timestamp
    const timestamp = new Date().getTime();
    const filePath = `agreements/${agreementId}/${fileName.replace(/\s+/g, '_')}_${timestamp}.pdf`;

    // Upload the file through the explicit tenant-scoped storage API
    try {
      const uploadedDocument = await uploadTenantFile({
        bucket: 'documents',
        path: filePath,
        file: pdfBlob
      });
      const storedFilePath = uploadedDocument?.path || filePath;
      const documentUrl = uploadedDocument?.url || buildStorageUrl('documents', storedFilePath);

      console.log(`Document created successfully: ${documentUrl}`);

      return {
        success: true,
        url: documentUrl,
        path: storedFilePath
      };
    } catch (storageError) {
      console.error('Error uploading document to storage:', storageError);
      return { success: false, error: storageError };
    }
  } catch (error) {
    console.error('Error creating document:', error);
    return {
      success: false,
      error: error.message || error
    };
  }
}

// Map Evia status to our status format

export {
  processHtmlContent,
  createDocument
};
