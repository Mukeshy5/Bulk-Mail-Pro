import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";

const subscriptionStatuses = new Set([
  "pending",
  "subscribed",
  "unsubscribed",
  "bounced",
  "blocked",
]);

const sortableColumns = {
  name: "full_name",
  email: "email",
  company: "company",
  status: "subscription_status",
  added: "created_at",
};

function contactFromRow(row) {
  if (!row) return null;

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    company: row.company,
    phone: row.phone,
    address: row.address,
    secondaryEmail: row.secondary_email,
    secondaryPhone: row.secondary_phone,
    secondaryAddress: row.secondary_address,
    subscriptionStatus: row.subscription_status,
  };
}

export function normalizeContactEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function normalizeContactPhone(value) {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

export function normalizeContactAddress(value) {
  return typeof value === "string"
    ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase()
    : "";
}

function duplicateContactError(database, contact, excludeId = null, checks = {}) {
  const checkEmail =
    checks.email === undefined && checks.secondaryEmail === undefined
      ? true
      : checks.email === true || checks.secondaryEmail === true;
  const checkPhone =
    checks.phone === undefined && checks.secondaryPhone === undefined
      ? true
      : checks.phone === true || checks.secondaryPhone === true;
  const checkAddress =
    checks.address === undefined && checks.secondaryAddress === undefined
      ? true
      : checks.address === true || checks.secondaryAddress === true;
  if (!checkEmail && !checkPhone && !checkAddress) return null;

  const rows = database
    .prepare(
      excludeId
        ? "SELECT email, secondary_email, phone, secondary_phone, address, secondary_address FROM contacts WHERE id <> ?"
        : "SELECT email, secondary_email, phone, secondary_phone, address, secondary_address FROM contacts",
    )
    .all(...(excludeId ? [excludeId] : []));
  const emails = [contact.email, contact.secondaryEmail].filter(Boolean);
  const phones = [contact.phone, contact.secondaryPhone]
    .map(normalizeContactPhone)
    .filter(Boolean);
  const addresses = [contact.address, contact.secondaryAddress]
    .map(normalizeContactAddress)
    .filter(Boolean);

  if (
    checkEmail &&
    rows.some((row) =>
      [row.email, row.secondary_email].some((value) =>
        emails.includes(normalizeContactEmail(value)),
      ),
    )
  )
    return "A contact with that email address already exists.";
  if (
    checkPhone &&
    phones.length &&
    rows.some((row) =>
      [row.phone, row.secondary_phone].some((value) =>
        phones.includes(normalizeContactPhone(value)),
      ),
    )
  )
    return "A contact with that phone number already exists.";
  if (
    checkAddress &&
    addresses.length &&
    rows.some((row) =>
      [row.address, row.secondary_address].some((value) =>
        addresses.includes(normalizeContactAddress(value)),
      ),
    )
  )
    return "A contact with that postal address already exists.";
  return null;
}

function recordActivity(database, actorUserId, action, entityType, entityId, description) {
  database
    .prepare(
      `INSERT INTO activity_log (
        id, actor_user_id, action, entity_type, entity_id, description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actorUserId,
      action,
      entityType,
      entityId,
      description,
      new Date().toISOString(),
    );
}

export function validateContact(
  input,
  { requirePhone = false } = {},
) {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Enter the contact details." };
  }

  const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
  const email = normalizeContactEmail(input.email);
  const secondaryEmail = normalizeContactEmail(input.secondaryEmail);
  const subscriptionStatus = input.subscriptionStatus || "pending";

  if (!fullName || fullName.length > 150) {
    return { ok: false, error: "Enter a contact name (up to 150 characters)." };
  }
  if (
    email.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9-]+\.)+[a-z0-9-]{2,}$/i.test(email)
  ) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (
    secondaryEmail &&
    (secondaryEmail.length > 254 ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9-]+\.)+[a-z0-9-]{2,}$/i.test(secondaryEmail))
  ) {
    return { ok: false, error: "Enter a valid second email address." };
  }
  if (secondaryEmail && secondaryEmail === email) {
    return {
      ok: false,
      error: "The second email address must be different from the first.",
    };
  }
  if (!subscriptionStatuses.has(subscriptionStatus)) {
    return { ok: false, error: "Choose a valid subscription status." };
  }
  const consentSource =
    typeof input.consentSource === "string" ? input.consentSource.trim().slice(0, 255) : "";
  let consentAt = null;
  if (input.consentAt) {
    const parsedDate = new Date(input.consentAt);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now()) {
      return {
        ok: false,
        error: "Enter a valid consent date that is not in the future.",
      };
    }
    consentAt = parsedDate.toISOString();
  }
  if (subscriptionStatus === "subscribed" && (!consentSource || !consentAt)) {
    return {
      ok: false,
      error: "Active subscribers need a recorded consent source and date.",
    };
  }

  const textFields = [
    ["company", 150],
    ["phone", 50],
    ["address", 500],
    ["secondaryPhone", 50],
    ["secondaryAddress", 500],
    ["consentEvidence", 1000],
  ];
  const contact = {
    fullName,
    email,
    secondaryEmail,
    subscriptionStatus,
    consentSource: consentSource || null,
    consentAt,
  };

  for (const [field, maxLength] of textFields) {
    const value = typeof input[field] === "string" ? input[field].trim() : "";
    if (value.length > maxLength) {
      return {
        ok: false,
        error: `${field} must be ${maxLength} characters or fewer.`,
      };
    }
    contact[field] = value;
  }
  const secondaryPhone = normalizeContactPhone(contact.secondaryPhone);
  if (
    secondaryPhone &&
    normalizeContactPhone(contact.phone) === secondaryPhone
  ) {
    return {
      ok: false,
      error: "The second phone number must be different from the first.",
    };
  }
  if (
    contact.secondaryAddress &&
    normalizeContactAddress(contact.address) ===
      normalizeContactAddress(contact.secondaryAddress)
  ) {
    return {
      ok: false,
      error: "The second postal address must be different from the first.",
    };
  }
  if (requirePhone && !contact.phone) {
    return { ok: false, error: "Enter a phone number." };
  }
  return { ok: true, contact };
}

function isSuppressed(database, email) {
  return Boolean(database.prepare("SELECT email FROM suppression_list WHERE email = ?").get(email));
}

export function getContact(database, id) {
  const row = database.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
  return row
    ? { ok: true, contact: contactFromRow(row) }
    : { ok: false, error: "Contact not found." };
}

export function createContact(database, actorUserId, input) {
  const validated = validateContact(input, {
    requirePhone: true,
  });
  if (!validated.ok) return validated;
  const { contact } = validated;

  if (contact.subscriptionStatus === "subscribed" && isSuppressed(database, contact.email)) {
    return {
      ok: false,
      error: "This address is on the global suppression list and cannot be subscribed.",
    };
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    const create = database.transaction(() => {
      const duplicateError = duplicateContactError(database, contact);
      if (duplicateError) return { ok: false, error: duplicateError };
      database
        .prepare(
          `INSERT INTO contacts (
            id, full_name, email, secondary_email, company, phone, secondary_phone,
            address, secondary_address, subscription_status,
            consent_source, consent_at, consent_evidence, created_at, updated_at
          ) VALUES (
            @id, @fullName, @email, @secondaryEmail, @company, @phone, @secondaryPhone,
            @address, @secondaryAddress, @subscriptionStatus,
            @consentSource, @consentAt, @consentEvidence, @createdAt, @updatedAt
          )`,
        )
        .run({
          id,
          ...contact,
          createdAt: now,
          updatedAt: now,
        });
      recordActivity(database, actorUserId, "contact.created", "contact", id, "Contact created");
      return { ok: true };
    });
    const result = create.immediate();
    if (!result.ok) return result;
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return { ok: false, error: "A contact with that email already exists." };
    }
    throw error;
  }

  return getContact(database, id);
}

export function updateContact(database, actorUserId, id, input) {
  const current = database.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
  if (!current) return { ok: false, error: "Contact not found." };

  const validated = validateContact({
    ...input,
    address: input?.address ?? current.address,
    secondaryEmail: input?.secondaryEmail ?? current.secondary_email,
    secondaryPhone: input?.secondaryPhone ?? current.secondary_phone,
    secondaryAddress: input?.secondaryAddress ?? current.secondary_address,
    consentSource: input?.consentSource ?? current.consent_source,
    consentAt: input?.consentAt ?? current.consent_at,
    consentEvidence: input?.consentEvidence ?? current.consent_evidence,
  }, {
    requirePhone: true,
  });
  if (!validated.ok) return validated;
  const { contact } = validated;
  if (
    contact.email !== current.email &&
    contact.subscriptionStatus === "subscribed" &&
    current.consent_at &&
    contact.consentAt.slice(0, 10) === current.consent_at.slice(0, 10) &&
    contact.consentSource === current.consent_source &&
    contact.consentEvidence === current.consent_evidence
  ) {
    return {
      ok: false,
      error: "Record new consent for the new address or set the contact to pending.",
    };
  }
  if (
    contact.email === current.email &&
    contact.consentAt &&
    current.consent_at &&
    contact.consentAt.slice(0, 10) === current.consent_at.slice(0, 10)
  )
    contact.consentAt = current.consent_at;
  if (contact.subscriptionStatus === "subscribed" && isSuppressed(database, contact.email)) {
    return {
      ok: false,
      error: "This address is on the global suppression list and cannot be subscribed.",
    };
  }

  try {
    const update = database.transaction(() => {
      const duplicateError = duplicateContactError(database, contact, id, {
        email: contact.email !== current.email,
        secondaryEmail: contact.secondaryEmail !== current.secondary_email,
        phone:
          normalizeContactPhone(contact.phone) !==
          normalizeContactPhone(current.phone),
        secondaryPhone:
          normalizeContactPhone(contact.secondaryPhone) !==
          normalizeContactPhone(current.secondary_phone),
        address:
          normalizeContactAddress(contact.address) !==
          normalizeContactAddress(current.address),
        secondaryAddress:
          normalizeContactAddress(contact.secondaryAddress) !==
          normalizeContactAddress(current.secondary_address),
      });
      if (duplicateError) return { ok: false, error: duplicateError };
      database
        .prepare(
          `UPDATE contacts SET
            full_name = @fullName,
            email = @email,
            secondary_email = @secondaryEmail,
            company = @company,
            phone = @phone,
            secondary_phone = @secondaryPhone,
            address = @address,
            secondary_address = @secondaryAddress,
            subscription_status = @subscriptionStatus,
            consent_source = @consentSource,
            consent_at = @consentAt,
            consent_evidence = @consentEvidence,
            updated_at = @updatedAt
          WHERE id = @id`,
        )
        .run({
          id,
          ...contact,
          updatedAt: new Date().toISOString(),
        });
      recordActivity(database, actorUserId, "contact.updated", "contact", id, "Contact updated");
      return { ok: true };
    });
    const result = update.immediate();
    if (!result.ok) return result;
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return { ok: false, error: "A contact with that email already exists." };
    }
    throw error;
  }

  return getContact(database, id);
}

function contactFilters(filters = {}) {
  const clauses = [];
  const values = [];
  const search = typeof filters.search === "string" ? filters.search.trim() : "";
  const status = filters.status === "all" ? "" : filters.status || "";

  if (search) {
    const pattern = `%${search.slice(0, 100)}%`;
    clauses.push("(full_name LIKE ? OR email LIKE ? OR secondary_email LIKE ? OR company LIKE ? OR phone LIKE ? OR secondary_phone LIKE ? OR address LIKE ? OR secondary_address LIKE ?)");
    values.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }
  if (status) {
    if (!subscriptionStatuses.has(status)) {
      return { error: "Choose a valid subscription status filter." };
    }
    clauses.push("subscription_status = ?");
    values.push(status);
  }
  if (typeof filters.listId === "string" && filters.listId) {
    clauses.push(
      "EXISTS (SELECT 1 FROM contact_list_members m WHERE m.contact_id = contacts.id AND m.list_id = ?)",
    );
    values.push(filters.listId);
  }
  if (typeof filters.company === "string" && filters.company.trim()) {
    clauses.push("company LIKE ?");
    values.push(`%${filters.company.trim().slice(0, 100)}%`);
  }
  if (filters.ids !== undefined) {
    if (
      !Array.isArray(filters.ids) ||
      filters.ids.length > 5000 ||
      filters.ids.some((id) => typeof id !== "string")
    ) {
      return { error: "Select up to 5,000 valid contacts to export." };
    }
    const ids = [...new Set(filters.ids)];
    if (!ids.length) return { error: "Select at least one contact to export." };
    clauses.push(`id IN (${ids.map(() => "?").join(", ")})`);
    values.push(...ids);
  }

  return {
    where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    values,
  };
}

export function listContacts(database, filters = {}) {
  const filtered = contactFilters(filters);
  if (filtered.error) return { ok: false, error: filtered.error };

  const page = Number.isInteger(filters.page) ? Math.max(filters.page, 1) : 1;
  const pageSize = Number.isInteger(filters.pageSize)
    ? Math.min(Math.max(filters.pageSize, 1), 100)
    : 50;
  const sortBy = sortableColumns[filters.sortBy] ? filters.sortBy : "added";
  const direction = filters.sortOrder === "asc" ? "ASC" : "DESC";
  const total = database
    .prepare(`SELECT COUNT(*) AS count FROM contacts ${filtered.where}`)
    .get(...filtered.values).count;
  const rows = database
    .prepare(
      `SELECT * FROM contacts ${filtered.where}
       ORDER BY ${sortableColumns[sortBy]} ${direction}
       LIMIT ? OFFSET ?`,
    )
    .all(...filtered.values, pageSize, (page - 1) * pageSize);
  const contacts = rows.map(contactFromRow);
  if (filters.includeListMemberships === true && rows.length) {
    const ids = rows.map((row) => row.id);
    const memberships = database
      .prepare(
        `SELECT members.contact_id, lists.id AS list_id, lists.name AS list_name
         FROM contact_list_members AS members
         INNER JOIN contact_lists AS lists ON lists.id = members.list_id
         WHERE members.contact_id IN (${ids.map(() => "?").join(", ")})
         ORDER BY lists.name COLLATE NOCASE`,
      )
      .all(...ids);
    const membershipsByContact = new Map(ids.map((id) => [id, []]));
    for (const membership of memberships) {
      membershipsByContact.get(membership.contact_id)?.push({
        id: membership.list_id,
        name: membership.list_name,
      });
    }
    for (const contact of contacts) {
      contact.lists = membershipsByContact.get(contact.id) || [];
    }
  }

  return {
    ok: true,
    contacts,
    total,
    page,
    pageSize,
  };
}

export function deleteContact(database, actorUserId, id) {
  const remove = database.transaction(() => {
    const result = database.prepare("DELETE FROM contacts WHERE id = ?").run(id);
    if (!result.changes) return false;
    recordActivity(database, actorUserId, "contact.deleted", "contact", id, "Contact deleted");
    return true;
  });

  return remove.immediate() ? { ok: true } : { ok: false, error: "Contact not found." };
}

export function bulkDeleteContacts(database, actorUserId, ids) {
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 5000 ||
    ids.some((id) => typeof id !== "string")
  ) {
    return { ok: false, error: "Select between 1 and 5,000 contacts." };
  }
  const uniqueIds = [...new Set(ids)];
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const remove = database.transaction(() => {
    const result = database
      .prepare(`DELETE FROM contacts WHERE id IN (${placeholders})`)
      .run(...uniqueIds);
    if (result.changes) {
      recordActivity(
        database,
        actorUserId,
        "contacts.bulk_deleted",
        "contacts",
        null,
        `${result.changes} contacts deleted`,
      );
    }
    return result.changes;
  });

  return { ok: true, deleted: remove.immediate() };
}

export function getDashboardSummary(database, userId = null) {
  const contactCounts = database
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(subscription_status = 'subscribed') AS subscribed,
        SUM(subscription_status = 'pending') AS pending,
        SUM(subscription_status = 'unsubscribed') AS unsubscribed
      FROM contacts`,
    )
    .get();
  const listCount = database.prepare("SELECT COUNT(*) AS count FROM contact_lists").get().count;
  const suppressionCount = database
    .prepare("SELECT COUNT(*) AS count FROM suppression_list")
    .get().count;
  const statusDistribution = database
    .prepare(
      `SELECT subscription_status AS status, COUNT(*) AS count
       FROM contacts GROUP BY subscription_status`,
    )
    .all();
  const recentActivity = database
    .prepare(
      `SELECT a.id, a.action, a.entity_type AS entityType, a.description,
              a.created_at AS createdAt
       FROM activity_log a
       WHERE NOT EXISTS (
         SELECT 1 FROM activity_log_hidden h
         WHERE h.activity_id = a.id AND h.user_id = ?
       )
       ORDER BY a.created_at DESC LIMIT 8`,
    )
    .all(userId);

  return {
    ok: true,
    contacts: {
      total: contactCounts.total,
      subscribed: contactCounts.subscribed || 0,
      pending: contactCounts.pending || 0,
      unsubscribed: contactCounts.unsubscribed || 0,
    },
    contactLists: listCount,
    suppressedAddresses: suppressionCount,
    statusDistribution,
    recentActivity,
  };
}

export function selectContactIds(database, filters = {}) {
  const filtered = contactFilters(filters);
  if (filtered.error) return { ok: false, error: filtered.error };
  const rows = database
    .prepare(
      `SELECT id FROM contacts ${filtered.where}
       ORDER BY created_at DESC LIMIT 5001`,
    )
    .all(...filtered.values);
  if (rows.length > 5000) {
    return {
      ok: false,
      error: "More than 5,000 contacts match. Add filters before selecting all.",
    };
  }
  return { ok: true, ids: rows.map((row) => row.id), count: rows.length };
}

export function listContactLists(database, search = "") {
  const normalizedSearch = typeof search === "string" ? search.trim() : "";
  const rows = database
    .prepare(
      `SELECT
        lists.id, lists.name, lists.description,
        lists.created_at AS createdAt, lists.updated_at AS updatedAt,
        COUNT(members.contact_id) AS contactCount,
        SUM(contacts.subscription_status = 'subscribed') AS subscribedCount,
        SUM(contacts.subscription_status = 'unsubscribed') AS unsubscribedCount,
        SUM(
          CASE
            WHEN contacts.subscription_status = 'subscribed'
              AND NOT EXISTS (
                SELECT 1 FROM suppression_list
                WHERE suppression_list.email = contacts.email
              )
            THEN 1 ELSE 0
          END
        ) AS eligibleCount
      FROM contact_lists AS lists
      LEFT JOIN contact_list_members AS members ON members.list_id = lists.id
      LEFT JOIN contacts ON contacts.id = members.contact_id
      WHERE (? = '' OR lists.name LIKE ? OR lists.description LIKE ?)
      GROUP BY lists.id
      ORDER BY lists.name COLLATE NOCASE`,
    )
    .all(
      normalizedSearch.slice(0, 100),
      `%${normalizedSearch.slice(0, 100)}%`,
      `%${normalizedSearch.slice(0, 100)}%`,
    );

  return {
    ok: true,
    lists: rows.map((row) => ({
      ...row,
      subscribedCount: row.subscribedCount || 0,
      unsubscribedCount: row.unsubscribedCount || 0,
      eligibleCount: row.eligibleCount || 0,
    })),
  };
}

export function createContactList(database, actorUserId, input) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const description = typeof input?.description === "string" ? input.description.trim() : "";
  if (!name || name.length > 100 || description.length > 500) {
    return {
      ok: false,
      error: "List name is required (up to 100 characters); description is limited to 500.",
    };
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    const create = database.transaction(() => {
      database
        .prepare(
          `INSERT INTO contact_lists (id, name, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, name, description, now, now);
      recordActivity(
        database,
        actorUserId,
        "contact_list.created",
        "contact_list",
        id,
        "Contact list created",
      );
    });
    create.immediate();
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return { ok: false, error: "A list with that name already exists." };
    }
    throw error;
  }

  return {
    ok: true,
    list: listContactLists(database).lists.find((list) => list.id === id),
  };
}

export function updateContactList(database, actorUserId, id, input) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const description = typeof input?.description === "string" ? input.description.trim() : "";
  if (!name || name.length > 100 || description.length > 500) {
    return { ok: false, error: "List name and description are invalid." };
  }

  try {
    const update = database.transaction(() => {
      const result = database
        .prepare("UPDATE contact_lists SET name = ?, description = ?, updated_at = ? WHERE id = ?")
        .run(name, description, new Date().toISOString(), id);
      if (!result.changes) return false;
      recordActivity(
        database,
        actorUserId,
        "contact_list.updated",
        "contact_list",
        id,
        "Contact list updated",
      );
      return true;
    });
    if (!update.immediate()) return { ok: false, error: "Contact list not found." };
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return { ok: false, error: "A list with that name already exists." };
    }
    throw error;
  }

  return {
    ok: true,
    list: listContactLists(database).lists.find((list) => list.id === id),
  };
}

export function deleteContactList(database, actorUserId, id) {
  const remove = database.transaction(() => {
    const result = database.prepare("DELETE FROM contact_lists WHERE id = ?").run(id);
    if (!result.changes) return false;
    recordActivity(
      database,
      actorUserId,
      "contact_list.deleted",
      "contact_list",
      id,
      "Contact list deleted",
    );
    return true;
  });

  return remove.immediate() ? { ok: true } : { ok: false, error: "Contact list not found." };
}

export function getContactListMembers(database, id) {
  const list = database.prepare("SELECT id, name FROM contact_lists WHERE id = ?").get(id);
  if (!list) return { ok: false, error: "Contact list not found." };

  const members = database
    .prepare(
      `SELECT contacts.*
       FROM contacts
       INNER JOIN contact_list_members AS members ON members.contact_id = contacts.id
       WHERE members.list_id = ?
       ORDER BY contacts.full_name COLLATE NOCASE`,
    )
    .all(id);
  return { ok: true, list, contacts: members.map(contactFromRow) };
}

export function replaceContactListMembers(database, actorUserId, listId, contactIds) {
  if (
    !Array.isArray(contactIds) ||
    contactIds.length > 5000 ||
    contactIds.some((id) => typeof id !== "string")
  ) {
    return { ok: false, error: "Select up to 5,000 valid contacts." };
  }
  const uniqueIds = [...new Set(contactIds)];
  if (!database.prepare("SELECT id FROM contact_lists WHERE id = ?").get(listId)) {
    return { ok: false, error: "Contact list not found." };
  }
  if (uniqueIds.length) {
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const found = database
      .prepare(`SELECT id FROM contacts WHERE id IN (${placeholders})`)
      .all(...uniqueIds);
    if (found.length !== uniqueIds.length) {
      return {
        ok: false,
        error: "One or more selected contacts no longer exist.",
      };
    }
  }

  const replace = database.transaction(() => {
    database.prepare("DELETE FROM contact_list_members WHERE list_id = ?").run(listId);
    const addMember = database.prepare(
      "INSERT INTO contact_list_members (list_id, contact_id, added_at) VALUES (?, ?, ?)",
    );
    const now = new Date().toISOString();
    for (const contactId of uniqueIds) {
      addMember.run(listId, contactId, now);
    }
    recordActivity(
      database,
      actorUserId,
      "contact_list.members_replaced",
      "contact_list",
      listId,
      `Contact list membership updated (${uniqueIds.length} contacts)`,
    );
  });
  replace.immediate();

  return { ok: true, memberCount: uniqueIds.length };
}

function contactExportRows(database, filters = {}) {
  const filtered = contactFilters(filters);
  if (filtered.error) return { ok: false, error: filtered.error };
  const rows = database
    .prepare(
      `SELECT full_name, email, secondary_email, company, phone, secondary_phone,
              address, secondary_address, subscription_status
       FROM contacts ${filtered.where}
       ORDER BY created_at DESC`,
    )
    .all(...filtered.values);
  const columns = [
    ["Full Name", "full_name"],
    ["Email", "email"],
    ["Second Email", "secondary_email"],
    ["Company", "company"],
    ["Phone", "phone"],
    ["Second Phone", "secondary_phone"],
    ["Address", "address"],
    ["Second Address", "secondary_address"],
    ["Subscription Status", "subscription_status"],
  ];
  return { ok: true, rows, columns };
}

export function exportContactsCsv(database, filters = {}) {
  const dataset = contactExportRows(database, filters);
  if (!dataset.ok) return dataset;
  const escapeCsv = (value) => {
    const text = String(value ?? "");
    const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  };
  const csv = [
    dataset.columns.map(([label]) => escapeCsv(label)).join(","),
    ...dataset.rows.map((row) =>
      dataset.columns
        .map(([, field]) => escapeCsv(row[field]))
        .join(","),
    ),
  ].join("\r\n");

  return { ok: true, csv, count: dataset.rows.length };
}

export async function exportContacts(database, filters = {}, format = "csv") {
  const dataset = contactExportRows(database, filters);
  if (!dataset.ok) return dataset;
  if (!["csv", "xlsx"].includes(format)) {
    return { ok: false, error: "Choose CSV or Excel for the contact export." };
  }
  if (format === "csv") {
    const result = exportContactsCsv(database, filters);
    if (!result.ok) return result;
    return {
      ok: true,
      count: result.count,
      file: { name: "contacts.csv", format: "csv", text: result.csv },
    };
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Contacts");
  sheet.columns = dataset.columns.map(([header, key]) => ({
    header,
    key,
    width: Math.min(Math.max(header.length + 4, 16), 32),
  }));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.getRow(1).font = { bold: true };
  const safeCell = (value) =>
    typeof value === "string" && /^\s*[=+\-@]/.test(value)
      ? "'" + value
      : (value ?? "");
  for (const row of dataset.rows) {
    sheet.addRow(
      Object.fromEntries(
        dataset.columns.map(([, key]) => [
          key,
          safeCell(row[key]),
        ]),
      ),
    );
  }
  return {
    ok: true,
    count: dataset.rows.length,
    file: {
      name: "contacts.xlsx",
      format: "xlsx",
      base64: Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64"),
    },
  };
}

export function transferContacts(database, actor, { ids, destination, source, move = false } = {}) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 5000 ||
    !ids.every((id) => typeof id === "string") ||
    typeof destination !== "string" ||
    (move && (typeof source !== "string" || source === destination))
  ) {
    return {
      ok: false,
      error: "Choose contacts and a valid destination list.",
    };
  }
  return database
    .transaction(() => {
      const exists = database.prepare("SELECT 1 FROM contact_lists WHERE id = ?");
      if (!exists.get(destination) || (move && !exists.get(source)))
        return { ok: false, error: "List not found." };
      const add = database.prepare(
        "INSERT OR IGNORE INTO contact_list_members SELECT ?, id, ? FROM contacts WHERE id = ?",
      );
      const remove = database.prepare(
        "DELETE FROM contact_list_members WHERE list_id = ? AND contact_id = ?",
      );
      const now = new Date().toISOString();
      for (const id of new Set(ids)) {
        if (move && !remove.run(source, id).changes) continue;
        add.run(destination, now, id);
      }
      recordActivity(
        database,
        actor,
        move ? "contacts.moved" : "contacts.copied",
        "contact_list",
        destination,
        "List membership updated.",
      );
      return { ok: true };
    })
    .immediate();
}

export function updateContactStatuses(database, actor, { ids, status } = {}) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 5000 ||
    !ids.every((id) => typeof id === "string") ||
    !["subscribed", "pending", "unsubscribed", "blocked"].includes(status)
  ) {
    return { ok: false, error: "Choose contacts and a supported status." };
  }
  return database
    .transaction(() => {
      const select = database.prepare(
        "SELECT email, consent_source, consent_at FROM contacts WHERE id = ?",
      );
      const update = database.prepare(
        "UPDATE contacts SET subscription_status = ?, updated_at = ? WHERE id = ?",
      );
      let changed = 0;
      let skipped = 0;
      const now = new Date().toISOString();
      for (const id of new Set(ids)) {
        const row = select.get(id);
        if (
          !row ||
          (status === "subscribed" &&
            (!row.consent_source || !row.consent_at || isSuppressed(database, row.email)))
        ) {
          skipped += 1;
          continue;
        }
        changed += update.run(status, now, id).changes;
      }
      recordActivity(
        database,
        actor,
        "contacts.status_updated",
        "contact",
        null,
        changed + " contact statuses updated.",
      );
      return { ok: true, changed, skipped };
    })
    .immediate();
}
