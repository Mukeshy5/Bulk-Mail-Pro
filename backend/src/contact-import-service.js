import { parse } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  normalizeContactAddress,
  normalizeContactEmail,
  normalizeContactPhone,
  validateContact,
} from './contacts-service.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 10000;
const MAX_REPORT_ISSUES = 25;

function fileBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value).trim();
  if ('text' in value) return String(value.text).trim();
  if ('result' in value) return String(value.result ?? '').trim();
  if (Array.isArray(value.richText)) {
    return value.richText
      .map((part) => part.text)
      .join('')
      .trim();
  }
  return '';
}

function validateHeaders(headers) {
  const cleaned = headers.map((header) => String(header ?? '').trim());
  if (!cleaned.length || cleaned.some((header) => !header)) {
    return {
      ok: false,
      error: 'The first row must contain a name for every column.',
    };
  }
  if (
    new Set(cleaned.map((header) => header.toLowerCase())).size !==
    cleaned.length
  ) {
    return { ok: false, error: 'Column names must be unique.' };
  }
  return { ok: true, headers: cleaned };
}

async function parseFile(input) {
  if (!input || typeof input.fileName !== 'string') {
    return { ok: false, error: 'Choose a CSV, XLSX, or TXT file.' };
  }
  const bytes = fileBytes(input.fileData);
  if (!bytes?.length) {
    return { ok: false, error: 'The selected file is empty or invalid.' };
  }
  if (bytes.length > MAX_FILE_BYTES) {
    return { ok: false, error: 'Import files must be 10 MB or smaller.' };
  }

  const filename = path.basename(input.fileName).slice(0, 120);
  const extension = path.extname(filename).toLowerCase();
  let headers;
  let rawRows;

  if (extension === '.txt') {
    const lines = bytes
      .toString('utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) return { ok: false, error: 'The TXT file has no rows.' };
    headers = ['Full Name', 'Email'];
    rawRows = lines.map((line) => {
      const namedAddress = line.match(/^(.*?)\s*<([^<>]+)>$/);
      const email = namedAddress ? namedAddress[2].trim() : line;
      const fullName = namedAddress
        ? namedAddress[1].trim()
        : (email.split('@')[0] || email).replace(/[._+-]+/g, ' ');
      return { 'Full Name': fullName || email, Email: email };
    });
  } else if (extension === '.csv') {
    let rows;
    try {
      rows = parse(bytes.toString('utf8'), {
        bom: true,
        skip_empty_lines: true,
        trim: true,
        max_record_size: 10000,
      });
    } catch (error) {
      return {
        ok: false,
        error: `CSV could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    if (!rows.length) return { ok: false, error: 'The CSV file has no rows.' };
    const headerResult = validateHeaders(rows[0]);
    if (!headerResult.ok) return headerResult;
    headers = headerResult.headers;
    rawRows = rows.slice(1).map((row) => {
      const record = {};
      headers.forEach((header, index) => {
        record[header] = String(row[index] ?? '').trim();
      });
      return record;
    });
  } else if (extension === '.xlsx') {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(bytes);
    } catch (error) {
      return {
        ok: false,
        error: `XLSX could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount === 0) {
      return { ok: false, error: 'The workbook has no rows to import.' };
    }
    const headerResult = validateHeaders(
      Array.from({ length: worksheet.columnCount }, (_value, index) =>
        cellText(worksheet.getRow(1).getCell(index + 1).value),
      ),
    );
    if (!headerResult.ok) return headerResult;
    headers = headerResult.headers;
    rawRows = [];
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const record = {};
      headers.forEach((header, index) => {
        record[header] = cellText(row.getCell(index + 1).value);
      });
      if (Object.values(record).some(Boolean)) rawRows.push(record);
    }
  } else {
    return {
      ok: false,
      error: 'Only .csv, .xlsx, and .txt files are supported.',
    };
  }

  if (rawRows.length > MAX_ROWS) {
    return {
      ok: false,
      error: `Import files are limited to ${MAX_ROWS} data rows.`,
    };
  }
  return { ok: true, filename, headers, rows: rawRows };
}

export async function previewContactImport(input) {
  const parsed = await parseFile(input);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    filename: parsed.filename,
    headers: parsed.headers,
    totalRows: parsed.rows.length,
    previewRows: parsed.rows.slice(0, 8),
  };
}

function mappedContact(row, mapping, sharedConsent = null) {
  const get = (field) => {
    const header = mapping[field];
    return typeof header === 'string' ? (row[header] ?? '') : '';
  };
  return {
    fullName: get('fullName'),
    email: get('email'),
    secondaryEmail: get('secondaryEmail'),
    company: get('company'),
    phone: get('phone'),
    secondaryPhone: get('secondaryPhone'),
    address: get('address'),
    secondaryAddress: get('secondaryAddress'),
    consentSource: sharedConsent?.consentSource ?? get('consentSource'),
    consentAt: sharedConsent?.consentAt ?? get('consentAt'),
    consentEvidence: sharedConsent?.consentEvidence ?? get('consentEvidence'),
    subscriptionStatus: sharedConsent ? 'subscribed' : 'pending',
  };
}

function addActivity(database, actorUserId, importedCount, filename) {
  const now = new Date().toISOString();
  database
    .prepare(
      `INSERT INTO activity_log (
        id, actor_user_id, action, entity_type, entity_id, description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actorUserId,
      'contacts.imported',
      'contact_import',
      null,
      `${importedCount} contacts imported from ${filename}`,
      now,
    );
}

export async function importContacts(database, actorUserId, input) {
  const parsed = await parseFile(input);
  if (!parsed.ok) return parsed;

  let sharedConsent = null;
  if (input.subscriptionConsent?.subscribe === true) {
    const validatedConsent = validateContact({
      fullName: 'Import consent record',
      email: 'import-consent@example.com',
      subscriptionStatus: 'subscribed',
      consentSource: input.subscriptionConsent.source,
      consentAt: input.subscriptionConsent.date,
      consentEvidence: input.subscriptionConsent.evidence,
    });
    if (!validatedConsent.ok) {
      return {
        ok: false,
        error: `Shared consent details are invalid: ${validatedConsent.error}`,
      };
    }
    sharedConsent = {
      consentSource: validatedConsent.contact.consentSource,
      consentAt: validatedConsent.contact.consentAt,
      consentEvidence: validatedConsent.contact.consentEvidence,
    };
  }

  const listIds = input.listIds ?? (input.listId ? [input.listId] : []);
  if (
    !Array.isArray(listIds) ||
    listIds.length > 200 ||
    !listIds.every(
      (listId) =>
        typeof listId === 'string' &&
        database.prepare('SELECT 1 FROM contact_lists WHERE id = ?').get(listId),
    )
  ) {
    return { ok: false, error: 'Choose existing destination contact lists.' };
  }
  const uniqueListIds = [...new Set(listIds)];

  const mapping = input.mapping;
  if (
    !mapping ||
    typeof mapping !== 'object' ||
    !parsed.headers.includes(mapping.email)
  ) {
    return {
      ok: false,
      error: 'Map a spreadsheet column to Email before importing.',
    };
  }

  const hasNameMapping =
    parsed.headers.includes(mapping.fullName) ||
    (parsed.headers.includes(mapping.firstName) &&
      parsed.headers.includes(mapping.lastName));
  if (!hasNameMapping) {
    return {
      ok: false,
      error: 'Map Full Name, or map both First Name and Last Name.',
    };
  }

  const report = {
    filename: parsed.filename,
    totalRows: parsed.rows.length,
    imported: 0,
    duplicates: 0,
    invalid: 0,
    suppressed: 0,
    issues: [],
  };
  const seenEmails = new Set();
  const eligibleContacts = [];
  const existingEmails = new Set(
    database
      .prepare("SELECT email, secondary_email FROM contacts")
      .all()
      .flatMap(({ email, secondary_email }) => [email, secondary_email])
      .map(normalizeContactEmail)
      .filter(Boolean),
  );
  const existingPhones = new Set(
    database
      .prepare('SELECT phone, secondary_phone FROM contacts')
      .all()
      .flatMap(({ phone, secondary_phone }) => [phone, secondary_phone])
      .map(normalizeContactPhone)
      .filter(Boolean),
  );
  const existingAddresses = new Set(
    database
      .prepare('SELECT address, secondary_address FROM contacts')
      .all()
      .flatMap(({ address, secondary_address }) => [address, secondary_address])
      .map(normalizeContactAddress)
      .filter(Boolean),
  );
  const seenPhones = new Set();
  const seenAddresses = new Set();
  const suppressedEmail = database.prepare(
    'SELECT reason FROM suppression_list WHERE email = ?',
  );

  parsed.rows.forEach((row, index) => {
    const validated = validateContact(
      mappedContact(row, mapping, sharedConsent),
    );
    if (!validated.ok) {
      report.invalid += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({ row: index + 2, reason: validated.error });
      }
      return;
    }

    const email = validated.contact.email;
    const emails = [email, validated.contact.secondaryEmail].filter(Boolean);
    if (emails.some((value) => seenEmails.has(value))) {
      report.duplicates += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({
          row: index + 2,
          reason: 'Duplicate email address.',
        });
      }
      return;
    }
    for (const value of emails) seenEmails.add(value);
    const suppressed = suppressedEmail.get(email);
    if (suppressed) {
      report.suppressed += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({
          row: index + 2,
          reason: 'Address is suppressed (' + suppressed.reason + ').',
        });
      }
      return;
    }
    if (emails.some((value) => existingEmails.has(value))) {
      report.duplicates += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({
          row: index + 2,
          reason: 'Duplicate email address.',
        });
      }
      return;
    }

    const phones = [
      validated.contact.phone,
      validated.contact.secondaryPhone,
    ]
      .map(normalizeContactPhone)
      .filter(Boolean);
    if (
      phones.some((value) => existingPhones.has(value) || seenPhones.has(value))
    ) {
      report.duplicates += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({
          row: index + 2,
          reason: 'Duplicate phone number.',
        });
      }
      return;
    }

    const addresses = [
      validated.contact.address,
      validated.contact.secondaryAddress,
    ]
      .map(normalizeContactAddress)
      .filter(Boolean);
    if (
      addresses.some(
        (value) => existingAddresses.has(value) || seenAddresses.has(value),
      )
    ) {
      report.duplicates += 1;
      if (report.issues.length < MAX_REPORT_ISSUES) {
        report.issues.push({
          row: index + 2,
          reason: 'Duplicate postal address.',
        });
      }
      return;
    }

    eligibleContacts.push({ contact: validated.contact, row: index + 2 });
    for (const phone of phones) seenPhones.add(phone);
    for (const address of addresses) seenAddresses.add(address);
  });

  const insert = database.prepare(
    `INSERT INTO contacts (
      id, full_name, email, secondary_email, company, phone, secondary_phone,
      address, secondary_address, subscription_status,
      consent_source, consent_at, consent_evidence, created_at, updated_at
    ) VALUES (
      @id, @fullName, @email, @secondaryEmail, @company, @phone, @secondaryPhone,
      @address, @secondaryAddress, @subscriptionStatus,
      @consentSource, @consentAt, @consentEvidence, @now, @now
    )`,
  );
  const saveReport = database.prepare(
    `INSERT INTO import_jobs (
      id, actor_user_id, filename, total_rows, imported_count, duplicate_count,
      invalid_count, suppressed_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const saveImport = database.transaction(() => {
    const now = new Date().toISOString();
    const currentRows = database
      .prepare(
        'SELECT email, secondary_email, phone, secondary_phone, address, secondary_address FROM contacts',
      )
      .all();
    const currentEmails = new Set(
      currentRows
        .flatMap(({ email, secondary_email }) => [email, secondary_email])
        .map(normalizeContactEmail)
        .filter(Boolean),
    );
    const currentPhones = new Set(
      currentRows
        .flatMap(({ phone, secondary_phone }) => [phone, secondary_phone])
        .map(normalizeContactPhone)
        .filter(Boolean),
    );
    const currentAddresses = new Set(
      currentRows
        .flatMap(({ address, secondary_address }) => [address, secondary_address])
        .map(normalizeContactAddress)
        .filter(Boolean),
    );
    const addMember = database.prepare(
      'INSERT INTO contact_list_members VALUES (?, ?, ?)',
    );
    let imported = 0;
    for (const { contact, row } of eligibleContacts) {
      const emails = [contact.email, contact.secondaryEmail].filter(Boolean);
      const phones = [contact.phone, contact.secondaryPhone]
        .map(normalizeContactPhone)
        .filter(Boolean);
      const addresses = [contact.address, contact.secondaryAddress]
        .map(normalizeContactAddress)
        .filter(Boolean);
      const duplicateReason = emails.some((email) => currentEmails.has(email))
        ? 'Duplicate email address.'
        : phones.some((phone) => currentPhones.has(phone))
          ? 'Duplicate phone number.'
          : addresses.some((address) => currentAddresses.has(address))
            ? 'Duplicate postal address.'
            : '';
      if (duplicateReason) {
        report.duplicates += 1;
        if (report.issues.length < MAX_REPORT_ISSUES) {
          report.issues.push({ row, reason: duplicateReason });
        }
        continue;
      }

      const id = randomUUID();
      insert.run({
        id,
        ...contact,
        now,
      });
      for (const listId of uniqueListIds) addMember.run(listId, id, now);
      for (const email of emails) currentEmails.add(email);
      for (const phone of phones) currentPhones.add(phone);
      for (const address of addresses) currentAddresses.add(address);
      imported += 1;
    }

    report.imported = imported;
    saveReport.run(
      randomUUID(),
      actorUserId,
      parsed.filename,
      report.totalRows,
      report.imported,
      report.duplicates,
      report.invalid,
      report.suppressed,
      now,
    );
    addActivity(database, actorUserId, report.imported, parsed.filename);
  });
  saveImport.immediate();

  return { ok: true, report };
}
