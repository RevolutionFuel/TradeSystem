/* Served from the trade system's own site (19 Dec 2026), not the Paris
   shared-js edge function: from Australia that was an extra uncached trip to
   Paris on every page load. Edit it here; it deploys with index.html. */
/* ===================================================================
   Trade System — Shared Auth & Offline Data Layer
   =================================================================== */
(function (global) {
  'use strict';

  const SUPABASE_URL = 'https://dxaajzdolalessivlseg.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_3REKuAL3IxHOMvvjirFMsw_OywzGy8N';

  if (!global.supabase || !global.supabase.createClient) {
    console.error('TS: @supabase/supabase-js was not found. Load it before shared.js.');
  }
  const client = global.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  const DB_NAME = 'trade_system_cache';
  const DB_VERSION = 1;
  const STORE = 'reference_data';

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function cacheGet(key) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => reject(req.error);
      });
    } catch (e) { console.warn('TS cache read failed', key, e); return null; }
  }

  async function cacheSet(key, value) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put({ key, value, cachedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { console.warn('TS cache write failed', key, e); }
  }

  // Structured address — matches the database's own columns directly
  // (address_line1, address_line2, city, postal_code, country), rather than
  // the flat joined-lines array the app used before this was a real table.
  function addressFrom(org) {
    return {
      line1: org.address_line1 || '',
      line2: org.address_line2 || '',
      city: org.city || '',
      postalCode: org.postal_code || '',
      country: org.country || ''
    };
  }

  // The database's web API returns at most 1,000 rows a request, whatever
  // .limit() asks for, and says nothing when it stops there (20 Dec 2026:
  // 628 ports and 107 orders, both growing). Lists that could outgrow that
  // ask for an exact count with the usual single request, so nothing changes
  // while they're under the cap. Past it, the list is read again a page at a
  // time in a fixed order (pageOrder, by default id), so no row is missed or
  // repeated.
  async function selectAllRows(table, columns, apply, pageOrder) {
    const first = await apply(client.from(table).select(columns, { count: 'exact' }));
    if (first.error) throw first.error;
    const rows = first.data || [];
    const total = typeof first.count === 'number' ? first.count : rows.length;
    if (rows.length >= total) return rows;
    const all = [];
    while (all.length < total) {
      let q = apply(client.from(table).select(columns));
      (pageOrder || ['id']).forEach(c => { q = q.order(c); });
      const { data, error } = await q.range(all.length, total - 1);
      if (error) throw error;
      if (!data || !data.length) break;
      all.push(...data);
    }
    return all;
  }

  async function fetchVessels() {
    const data = await selectAllRows('vessels', 'id, name, imo, mmsi, mmsi_verified_at, flag, flag_code, fitting, notes, customer_org_id, main_image_path, logo_path, track_ais, callsign, length_m, beam_m, draught_m, gross_tonnage, deadweight_tonnes, year_built, former_names, specs_updated_at, next_destination, next_eta, eta_updated_at, last_position_lat, last_position_lon, last_position_sog, last_position_cog, last_position_heading, last_position_nav_status, last_position_ais_timestamp, last_position_received_at, organizations(name)', q => q.is('deleted_at', null));
    return data.map(v => ({ id: v.id, name: v.name, imo: v.imo || '', mmsi: v.mmsi || '', mmsiVerifiedAt: v.mmsi_verified_at || '', flag: v.flag || '', flagCode: v.flag_code || '',
      owner: (v.organizations && v.organizations.name) || '', fitting: v.fitting || '', ownerId: v.customer_org_id || '', notes: v.notes || '',
      mainImagePath: v.main_image_path || '', logoPath: v.logo_path || '', trackAis: !!v.track_ais,
      callsign: v.callsign || '', lengthM: v.length_m ?? '', beamM: v.beam_m ?? '', draughtM: v.draught_m ?? '',
      grossTonnage: v.gross_tonnage ?? '', deadweightTonnes: v.deadweight_tonnes ?? '', yearBuilt: v.year_built ?? '', specsUpdatedAt: v.specs_updated_at || '',
      formerNames: (v.former_names || []).map(fn => ({ name: fn.name, yearUntil: fn.yearUntil || null })),
      nextDestination: v.next_destination || '', nextEta: v.next_eta || '', etaUpdatedAt: v.eta_updated_at || '',
      lastPosition: (v.last_position_lat != null && v.last_position_lon != null) ? {
        latitude: v.last_position_lat, longitude: v.last_position_lon, sog: v.last_position_sog, cog: v.last_position_cog,
        heading: v.last_position_heading, navStatus: v.last_position_nav_status,
        aisTimestamp: v.last_position_ais_timestamp, receivedAt: v.last_position_received_at
      } : null }));
  }

  async function fetchContacts(vesselId, orgId) {
    const cacheKey = 'ql-contacts:' + (vesselId || '') + ':' + (orgId || '');
    if (!vesselId && !orgId) return { vesselContacts: [], orgContacts: [] };
    if (navigator.onLine) {
      try {
        const [vesselRes, orgRes] = await Promise.all([
          vesselId
            ? client.from('contacts').select('id, name, alias, job_title, phone, email, is_primary').eq('vessel_id', vesselId).is('deleted_at', null)
            : Promise.resolve({ data: [] }),
          orgId
            ? client.from('contacts').select('id, name, alias, job_title, phone, email, is_primary').eq('organization_id', orgId).is('deleted_at', null)
            : Promise.resolve({ data: [] })
        ]);
        if (vesselRes.error) throw vesselRes.error;
        if (orgRes.error) throw orgRes.error;
        const shape = c => ({ id: c.id, name: c.name, alias: c.alias || '', jobTitle: c.job_title || '', phone: c.phone || '', email: c.email || '', isPrimary: !!c.is_primary });
        const result = { vesselContacts: (vesselRes.data || []).map(shape), orgContacts: (orgRes.data || []).map(shape) };
        await cacheSet(cacheKey, result);
        return result;
      } catch (e) { console.warn('TS: Supabase contacts fetch failed — falling back to cache', e); }
    }
    const cached = await cacheGet(cacheKey);
    return cached || { vesselContacts: [], orgContacts: [] };
  }

  async function saveContact(contact, target, contactId) {
    const row = {
      name: contact.name,
      alias: contact.alias || null,
      job_title: contact.jobTitle || null,
      phone: contact.phone || null,
      email: contact.email || null,
      organization_id: target.organizationId || null,
      vessel_id: target.vesselId || null
    };
    if (contact.isPrimary) row.is_primary = true;
    return upsertRow('contacts', contactId, row);
  }
  async function deleteContact(id) { return softDeleteRow('contacts', id); }

  async function setContactDefault(contactId, isDefault) {
    const { error } = await client.from('contacts').update({ is_primary: !!isDefault }).eq('id', contactId);
    if (error) throw error;
  }

  async function fetchAgents() {
    const data = await selectAllRows('organizations', 'id, name, notes, roles, contacts(id, name, job_title, phone, email, is_primary)',
      q => q.contains('roles', ['agent']).is('deleted_at', null));
    return data.map(a => {
      const contacts = a.contacts || [];
      const primary = contacts.find(c => c.is_primary) || contacts[0] || null;
      return {
        id: a.id, name: a.name, notes: a.notes || '', roles: a.roles || [],
        contactName: (primary && primary.name) || '', telephone: (primary && primary.phone) || '',
        email: (primary && primary.email) || '', primaryContactId: (primary && primary.id) || ''
      };
    });
  }

  // Operational Notes (shown on Quote/Customer Confirmation) - a real,
  // shared table at last, replacing the old saveList()-only local storage
  // that never actually persisted anything on this deployment (window.
  // storage doesn't exist outside Claude's own artifact environment, so
  // every edit/delete here was silently lost on the next page load). The
  // table's context column already distinguishes these ('quote') from
  // Supply Confirmation's separate notes list ('supply'), so the same
  // three functions below can back that list too whenever it's wired up.
  async function fetchQuoteNotes() {
    const { data, error } = await client.from('operational_notes')
      .select('id, text, def').eq('context', 'quote').is('deleted_at', null);
    if (error) throw error;
    return data.map(n => ({ id: n.id, text: n.text, def: !!n.def }));
  }
  async function saveOperationalNote(note, context, noteId) {
    return upsertRow('operational_notes', noteId, { text: note.text, def: !!note.def, context });
  }
  async function deleteOperationalNote(id) { return softDeleteRow('operational_notes', id); }

  const BROKER_NAMES = {
    'barnaby@revolutionfuel.com': 'Barnaby Skipwith',
    'john@revolutionfuel.com': 'John Sipson'
  };
  function statusLabelToEnum(label) {
    return (label || 'Enquiry').toLowerCase().replace(/ /g, '_');
  }
  function invoiceTypeToDb(t) {
    const map = { invoice: 'Invoice', proforma: 'Proforma', commission: 'Commission' };
    return map[(t || '').toLowerCase()] || null;
  }

  async function nextOrderNumber() {
    const { data, error } = await client.rpc('next_order_number');
    if (error) throw error;
    return data;
  }
  async function nextQuoteRef() {
    const { data, error } = await client.rpc('next_quote_ref');
    if (error) throw error;
    return data;
  }

  async function saveOrder(state, dbId) {
    const statusEnum = statusLabelToEnum(state.orderStatus);
    // The signed-in user from the local session (19 Dec 2026), not
    // auth.getUser(), which was a round trip to the auth server on every save.
    const { data: { session: currentSession } } = await client.auth.getSession();
    const currentUser = currentSession && currentSession.user;
    // The broker assigned to this deal - the person's own explicit choice
    // (state.broker, from the Assigned Broker dropdown on the Order page)
    // always wins when set. Falls back to the old auto-lookup-by-creator
    // behavior (whoever's signed in) only when it isn't - e.g. an order
    // saved before this field existed, or the rare case of a signed-in
    // user outside the two known brokers.
    const email = currentUser && currentUser.email;
    const brokerValue = state.broker || BROKER_NAMES[email] || email || null;
    const row = {
      quote_ref: state.quoteRef || null,
      order_number: state.orderNumber || null,
      status: statusEnum,
      status_is_manual_override: !!state.manualStatusOverride,
      vessel_id: state.vesselId || null,
      vessel_name_snapshot: state.vesselNameSnapshot || null,
      customer_org_id: state.customerOrgId || null,
      customer_name_snapshot: state.customerNameSnapshot || null,
      agent_org_id: null,
      default_supplier_org_id: state.supplierOrgId || null,
      supplier_name_snapshot: state.supplierNameSnapshot || null,
      port_id: state.portId || null,
      port_name_snapshot: state.portNameSnapshot || null,
      port_location_text: state.portLocation || null,
      eta: state.eta || null,
      // The dashboard/spreadsheet-facing delivery date - deliberately separate
      // from the eta column above, which stays the Order page's own original
      // field value (restored into that input as-is on reload). This one
      // prefers finalETA (the Invoice page's own, later revision) once it's
      // been entered, since that's the real, final delivery date for this
      // trade - falling back to the original eta otherwise. Already an
      // existing column, already read by listOrders() (r.deliveryDate ||
      // r.eta) - it just was never actually being written to before.
      delivery_date: state.finalETA || state.eta || null,
      delivery_time: state.deliveryTime || null,
      quote_date: state.quoteDate || null,
      payment_terms: state.paymentLineText || null,
      supply_payment_terms: state.supPaymentLineText || null,
      invoice_type: invoiceTypeToDb(state.invoiceType),
      final_eta: state.finalETA || null,
      cost_adjustment_amount: state.costAdjustmentAmount || null,
      cost_adjustment_currency: state.costAdjustmentCurrency || null,
      cost_adjustment_description: state.costAdjustmentDescription || null,
      supplier_invoice_number: state.supplierInvoiceNumber || null,
      total_volume_litres: (state.totalVolumeLitres === '' || state.totalVolumeLitres == null) ? null : state.totalVolumeLitres,
      sales_total: (state.salesTotal === '' || state.salesTotal == null) ? null : state.salesTotal,
      sales_currency: state.salesCurrency || null,
      purchase_total: (state.purchaseTotal === '' || state.purchaseTotal == null) ? null : state.purchaseTotal,
      purchase_currency: state.purchaseCurrency || null,
      broker: brokerValue,
      reminder_enabled: !!state.reminderEnabled,
      reminder_local_datetime: state.reminderLocalDatetime || null,
      reminder_is_local_time: state.reminderIsLocalTime !== false,
      reminder_send_at_utc: state.reminderSendAtUtc || null,
      reminder_broker_email: state.reminderEnabled ? ((currentUser && currentUser.email) || null) : null,
      details: state
    };
    if (!state.reminderEnabled) row.reminder_sent_at = null;

    // A quote reference already used by another order: surfaced as its own
    // recognisable error with a fresh suggestion (see below), not as a
    // connection problem.
    async function quoteRefCollision() {
      const collisionErr = new Error('That quote reference is already in use by another order.');
      collisionErr.isQuoteRefCollision = true;
      try {
        const { data: freshRef } = await client.rpc('next_quote_ref');
        collisionErr.suggestedQuoteRef = freshRef || null;
      } catch (e2) { collisionErr.suggestedQuoteRef = null; }
      return collisionErr;
    }

    // D4 (19 Dec 2026): the whole save in one database call, save_order(),
    // all-or-nothing, instead of the chain of separate requests below (one
    // round trip to Paris instead of six or more). The lines and fees are
    // built exactly as the old requests built them. If the function isn't
    // there (PGRST202), the old step-by-step save below still runs.
    const lineRows = (state.orderProductLines || []).map((p, i) => ({
      product_id: p.productId || null, product_name_snapshot: p.productName || null,
      supplier_org_id: p.supplierOrgId || null, supplier_name_snapshot: p.supplierName || null,
      line_order: i, quantity: p.quantity || null, final_quantity: p.finalQuantity || null,
      final_buy_quantity: p.finalBuyQuantity || null, sell_price: p.sellPrice || null,
      sell_currency: p.sellCurrency || null, sell_unit: p.sellUnit || null,
      delivery_price_included: !!p.deliveryPriceIncluded, cost_price: p.costPrice || null,
      cost_currency: p.costCurrency || null, cost_unit: p.costUnit || null, exchange_rate: p.exchangeRate || null,
      spec_sheets: p.specSheets || [],
      fees: (p.fees || []).map(f => ({
        side: f.side, fee_type: f.description || 'Fee',
        amount: (f.amount === '' || f.amount == null) ? null : f.amount, currency: f.currency || null, description: f.description || null
      }))
    }));
    {
      const { data: savedId, error: rpcErr } = await client.rpc('save_order', {
        p_id: isRealUuid(dbId) ? dbId : null, p_row: row, p_lines: lineRows, p_was_manual: !!state.manualStatusOverride
      });
      if (!rpcErr && savedId) return { id: savedId, quoteRef: row.quote_ref };
      if (rpcErr) {
        if (rpcErr.code === '23505' && (rpcErr.message || '').includes('quote_ref')) throw await quoteRefCollision();
        if (rpcErr.code !== 'PGRST202') throw rpcErr;
        console.warn('TS: save_order() not found - saving step by step');
      }
    }

    let orderId = dbId;
    let previousStatus = null;

    if (isRealUuid(dbId)) {
      const { data: existing, error: fetchErr } = await client.from('orders').select('status').eq('id', dbId).single();
      if (fetchErr) throw fetchErr;
      previousStatus = existing.status;
      const { error } = await client.from('orders').update(row).eq('id', dbId);
      if (error) throw error;
    } else {
      const { data, error } = await client.from('orders').insert(row).select('id').single();
      if (error) {
        if (error.code === '23505' && (error.message || '').includes('quote_ref')) {
          // The reference is already taken by another order - could be the
          // offline-fallback local counter (used when this RPC was
          // unreachable at save time) having assigned something stale, or
          // simply someone typing/pasting a reference that already exists.
          // Either way this isn't a connection problem, so it shouldn't be
          // reported as one - surface it as its own recognisable error with
          // a genuinely fresh, real suggestion attached, and let the
          // frontend put the actual choice to the person rather than
          // silently swapping their reference out from under them.
          throw await quoteRefCollision();
        }
        throw error;
      }
      orderId = data.id;
    }

    await client.from('order_products').delete().eq('order_id', orderId);
    const lines = state.orderProductLines || [];
    for (let i = 0; i < lines.length; i++) {
      const p = lines[i];
      const { data: inserted, error } = await client.from('order_products').insert({
        order_id: orderId, product_id: p.productId || null, product_name_snapshot: p.productName || null,
        supplier_org_id: p.supplierOrgId || null, supplier_name_snapshot: p.supplierName || null,
        line_order: i, quantity: p.quantity || null, final_quantity: p.finalQuantity || null,
        final_buy_quantity: p.finalBuyQuantity || null, sell_price: p.sellPrice || null,
        sell_currency: p.sellCurrency || null, sell_unit: p.sellUnit || null,
        delivery_price_included: !!p.deliveryPriceIncluded, cost_price: p.costPrice || null,
        cost_currency: p.costCurrency || null, cost_unit: p.costUnit || null, exchange_rate: p.exchangeRate || null,
        spec_sheets: p.specSheets || []
      }).select('id').single();
      if (error) throw error;
      const fees = p.fees || [];
      if (fees.length) {
        const feeRows = fees.map(f => ({
          order_product_id: inserted.id, side: f.side, fee_type: f.description || 'Fee',
          amount: (f.amount === '' || f.amount == null) ? null : f.amount, currency: f.currency || null, description: f.description || null
        }));
        const { error: feeError } = await client.from('order_product_fees').insert(feeRows);
        if (feeError) throw feeError;
      }
    }

    if (previousStatus !== null && previousStatus !== statusEnum) {
      await client.from('order_status_history').insert({
        order_id: orderId, from_status: previousStatus, to_status: statusEnum,
        was_manual: !!state.manualStatusOverride
      });
    }

    return { id: orderId, quoteRef: row.quote_ref };
  }

  async function loadOrder(id) {
    const { data, error } = await client.from('orders').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  }

  async function listOrders() {
    const data = await selectAllRows('orders', 'id, quote_ref, order_number, status, broker, eta, delivery_date, created_at, updated_at, total_volume_litres, sales_total, sales_currency, purchase_total, purchase_currency, invoice_number, paid_date, received_date, vessel_name_snapshot, customer_name_snapshot, supplier_name_snapshot, port_name_snapshot',
      q => q.is('deleted_at', null).order('updated_at', { ascending: false }));
    return data.map(o => ({
      id: o.id, quoteRef: o.quote_ref, orderNumber: o.order_number, status: o.status, broker: o.broker || '',
      vesselName: o.vessel_name_snapshot || '',
      customerName: o.customer_name_snapshot || '',
      supplierName: o.supplier_name_snapshot || '',
      portName: o.port_name_snapshot || '',
      eta: o.eta, deliveryDate: o.delivery_date,
      salesTotal: o.sales_total, salesCurrency: o.sales_currency,
      purchaseTotal: o.purchase_total, purchaseCurrency: o.purchase_currency,
      invoiceNumber: o.invoice_number, paidDate: o.paid_date, receivedDate: o.received_date,
      totalVolumeLitres: o.total_volume_litres,
      updatedAt: o.updated_at, createdAt: o.created_at
    }));
  }
  async function deleteOrder(id) {
    if (!isRealUuid(id)) return;
    const { error } = await client.from('orders').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  }
  async function markOrderStatus(id, statusEnum) {
    if (!isRealUuid(id)) return;
    const { error } = await client.from('orders').update({ status: statusEnum, status_is_manual_override: true }).eq('id', id);
    if (error) throw error;
  }

  async function updateOrderPaymentInfo(id, amountReceived, receivedDate, supplierPaidDate) {
    if (!isRealUuid(id)) return;
    const { error } = await client.from('orders').update({
      amount_received: (amountReceived === '' || amountReceived == null) ? null : Number(amountReceived),
      received_date: receivedDate || null,
      paid_date: supplierPaidDate || null
    }).eq('id', id);
    if (error) throw error;
  }

  async function fetchAppAssets() {
    const cacheKey = 'app-assets';
    if (navigator.onLine) {
      try {
        const { data, error } = await client.from('release_notes').select('version, changes').order('id', { ascending: false });
        if (error) throw error;
        const result = { release_notes: JSON.stringify(data.map(r => ({ version: r.version, changes: r.changes }))) };
        await cacheSet(cacheKey, result);
        return result;
      } catch (e) { console.warn('TS: Supabase release_notes fetch failed — falling back to cache', e); }
    }
    const cached = await cacheGet(cacheKey);
    return cached || {};
  }

  async function fetchUserPreferences() {
    const { data: { user } } = await client.auth.getUser();
    if (!user) return null;
    const { data, error } = await client.from('user_preferences').select('prefs').eq('user_id', user.id).maybeSingle();
    if (error) { console.warn('TS: fetchUserPreferences failed', error); return null; }
    return data ? data.prefs : null;
  }
  async function saveUserPreferences(prefs) {
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error('Not signed in');
    const { error } = await client.from('user_preferences').upsert({ user_id: user.id, prefs, updated_at: new Date().toISOString() });
    if (error) throw error;
  }

  async function saveInvoicePdf(orderId, base64Content) {
    const path = orderId + '/invoice.pdf';
    const bytes = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    const { error: uploadError } = await client.storage.from('invoices').upload(path, bytes, { contentType: 'application/pdf', upsert: true });
    if (uploadError) throw uploadError;
    const { error: updateError } = await client.from('orders').update({ invoice_pdf_path: path }).eq('id', orderId);
    if (updateError) throw updateError;
    return path;
  }
  async function getInvoicePdfUrl(path) {
    const { data, error } = await client.storage.from('invoices').createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  }

  async function uploadSupplierInvoiceFile(orderId, base64Content, contentType, extension) {
    const path = orderId + '/supplier-invoice.' + extension;
    const bytes = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    const { error: uploadError } = await client.storage.from('invoices').upload(path, bytes, { contentType, upsert: true });
    if (uploadError) throw uploadError;
    const { error: updateError } = await client.from('orders').update({
      supplier_invoice_file_path: path, supplier_invoice_file_uploaded_at: new Date().toISOString()
    }).eq('id', orderId);
    if (updateError) throw updateError;
    return path;
  }
  async function getSupplierInvoiceFileUrl(path) {
    const { data, error } = await client.storage.from('invoices').createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  }
  async function removeSupplierInvoiceFile(orderId) {
    const { error } = await client.from('orders').update({
      supplier_invoice_file_path: null, supplier_invoice_file_uploaded_at: null
    }).eq('id', orderId);
    if (error) throw error;
  }

  async function uploadSpecSheet(storageId, base64Content, contentType, extension) {
    const path = storageId + '.' + extension;
    const bytes = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    const { error } = await client.storage.from('spec-sheets').upload(path, bytes, { contentType, upsert: true });
    if (error) throw error;
    return path;
  }
  async function getSpecSheetUrl(path) {
    const { data, error } = await client.storage.from('spec-sheets').createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  }
  async function getSupplierSpecSheets(supplierOrgId) {
    const { data, error } = await client.from('order_products')
      .select('id, product_name_snapshot, spec_sheets, orders(id, order_number, quote_ref, vessel_name_snapshot, port_name_snapshot)')
      .eq('supplier_org_id', supplierOrgId);
    if (error) throw error;
    const flattened = [];
    for (const r of data) {
      for (const sheet of (r.spec_sheets || [])) {
        flattened.push({
          productName: r.product_name_snapshot || '', path: sheet.path, displayName: sheet.displayName || '',
          uploadedAt: sheet.uploadedAt, orderId: r.orders && r.orders.id, orderNumber: r.orders && r.orders.order_number,
          quoteRef: r.orders && r.orders.quote_ref, vesselName: r.orders && r.orders.vessel_name_snapshot, portName: r.orders && r.orders.port_name_snapshot
        });
      }
    }
    flattened.sort((a, b) => new Date(b.uploadedAt || 0) - new Date(a.uploadedAt || 0));
    return flattened;
  }

  async function getVesselDeals(vesselId) {
    const { data, error } = await client.from('orders')
      .select('id, order_number, quote_ref, status, eta, created_at, customer_name_snapshot, supplier_name_snapshot, port_name_snapshot')
      .eq('vessel_id', vesselId).is('deleted_at', null);
    if (error) throw error;
    const rows = data.map(o => ({
      id: o.id, orderNumber: o.order_number, quoteRef: o.quote_ref, status: o.status,
      dateForSort: o.eta || o.created_at, eta: o.eta, createdAt: o.created_at,
      customerName: o.customer_name_snapshot || '', supplierName: o.supplier_name_snapshot || '', portName: o.port_name_snapshot || ''
    }));
    rows.sort((a, b) => new Date(b.dateForSort || 0) - new Date(a.dateForSort || 0));
    return rows;
  }

  async function getSupplierDeals(supplierOrgId) {
    const [byDefault, byProduct] = await Promise.all([
      client.from('orders')
        .select('id, order_number, quote_ref, status, eta, created_at, vessel_name_snapshot, customer_name_snapshot, port_name_snapshot')
        .eq('default_supplier_org_id', supplierOrgId).is('deleted_at', null),
      client.from('order_products')
        .select('orders!inner(id, order_number, quote_ref, status, eta, created_at, vessel_name_snapshot, customer_name_snapshot, port_name_snapshot, deleted_at)')
        .eq('supplier_org_id', supplierOrgId)
    ]);
    if (byDefault.error) throw byDefault.error;
    if (byProduct.error) throw byProduct.error;
    const byId = new Map();
    const addRow = (o) => {
      if (!o || o.deleted_at) return;
      byId.set(o.id, {
        id: o.id, orderNumber: o.order_number, quoteRef: o.quote_ref, status: o.status,
        dateForSort: o.eta || o.created_at, eta: o.eta, createdAt: o.created_at,
        vesselName: o.vessel_name_snapshot || '', customerName: o.customer_name_snapshot || '', portName: o.port_name_snapshot || ''
      });
    };
    (byDefault.data || []).forEach(addRow);
    (byProduct.data || []).forEach(r => addRow(r.orders));
    const rows = Array.from(byId.values());
    rows.sort((a, b) => new Date(b.dateForSort || 0) - new Date(a.dateForSort || 0));
    return rows;
  }

  function getItemImageUrl(path) {
    if (!path) return null;
    const { data } = client.storage.from('item-images').getPublicUrl(path);
    return data && data.publicUrl;
  }

  async function uploadVesselDocument(vesselId, documentType, label, base64Content, contentType, extension) {
    if (documentType === 'certificate_of_registry') {
      const { error: clearErr } = await client.from('vessel_documents')
        .update({ is_current: false }).eq('vessel_id', vesselId).eq('document_type', 'certificate_of_registry').eq('is_current', true);
      if (clearErr) throw clearErr;
    }
    const fileId = crypto.randomUUID();
    const path = vesselId + '/' + documentType + '/' + fileId + '.' + extension;
    const bytes = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    const { error: uploadErr } = await client.storage.from('vessel-documents').upload(path, bytes, { contentType, upsert: true });
    if (uploadErr) throw uploadErr;
    const { data, error } = await client.from('vessel_documents').insert({
      vessel_id: vesselId, document_type: documentType, label: label || null,
      storage_path: path, file_name: label || path, mime_type: contentType, is_current: true
    }).select('id').single();
    if (error) throw error;
    return { id: data.id, path };
  }
  async function getVesselDocumentUrl(path) {
    const { data, error } = await client.storage.from('vessel-documents').createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  }
  async function getVesselDocuments(vesselId) {
    const { data, error } = await client.from('vessel_documents')
      .select('id, document_type, label, storage_path, file_name, uploaded_at')
      .eq('vessel_id', vesselId).eq('is_current', true)
      .order('uploaded_at', { ascending: false });
    if (error) throw error;
    return data.map(d => ({ id: d.id, documentType: d.document_type, label: d.label || d.file_name, path: d.storage_path, uploadedAt: d.uploaded_at }));
  }
  async function removeVesselDocument(id) {
    const { error } = await client.from('vessel_documents').update({ is_current: false }).eq('id', id);
    if (error) throw error;
  }

  async function uploadItemImage(entityType, entityId, kind, base64Content, contentType, extension) {
    const path = entityType + '/' + entityId + '/' + kind + '.' + extension;
    const bytes = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    const { error } = await client.storage.from('item-images').upload(path, bytes, { contentType, upsert: true });
    if (error) throw error;
    return path;
  }

  async function getVesselPositions(vesselId, limit) {
    const { data, error } = await client.from('vessel_positions')
      .select('latitude, longitude, sog, cog, heading, nav_status, ais_timestamp, received_at, mmsi')
      .eq('vessel_id', vesselId)
      .order('ais_timestamp', { ascending: false })
      .limit(limit || 1);
    if (error) throw error;
    return data.map(p => ({
      latitude: p.latitude, longitude: p.longitude, sog: p.sog, cog: p.cog, heading: p.heading,
      navStatus: p.nav_status, aisTimestamp: p.ais_timestamp, receivedAt: p.received_at, mmsi: p.mmsi
    }));
  }

  async function getSystemAlerts() {
    const { data, error } = await client.from('system_alerts')
      .select('id, source, severity, message, created_at')
      .is('acknowledged_at', null)
      .order('created_at', { ascending: false });
    if (error) { console.warn('TS: getSystemAlerts failed', error); return []; }
    return data.map(a => ({ id: a.id, source: a.source, severity: a.severity, message: a.message, createdAt: a.created_at }));
  }
  async function acknowledgeAlert(id) {
    const { data: { user } } = await client.auth.getUser();
    const { error } = await client.from('system_alerts')
      .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: (user && user.email) || null })
      .eq('id', id);
    if (error) throw error;
  }

  async function fetchOwners() {
    const data = await selectAllRows('organizations', 'id, name, vat_number, notes, roles, address_line1, address_line2, city, postal_code, country, contacts(name, job_title)',
      q => q.contains('roles', ['owner_customer']).is('deleted_at', null));
    return data.map(o => ({ name: o.name,
      contactName: (o.contacts || []).map(c => c.job_title ? (c.job_title + ' ' + c.name) : c.name).join(' / '),
      address: addressFrom(o), vatNumber: o.vat_number || '', uboNationality: '', notes: o.notes || '', roles: o.roles || [], id: o.id }));
  }

  async function fetchSuppliers() {
    const data = await selectAllRows('organizations', 'id, name, vat_number, notes, roles, address_line1, address_line2, city, postal_code, country, logo_path, contacts(name, job_title)',
      q => q.contains('roles', ['supplier']).is('deleted_at', null));
    return data.map(s => ({ name: s.name,
      contactName: (s.contacts || []).map(c => c.job_title ? (c.job_title + ' ' + c.name) : c.name).join(' / '),
      address: addressFrom(s), vatNumber: s.vat_number || '', notes: s.notes || '', roles: s.roles || [], id: s.id, logoPath: s.logo_path || '' }));
  }

  async function fetchProducts() {
    const data = await selectAllRows('products', 'id, name, category, sub_type, short_name', q => q.is('deleted_at', null));
    return data.map(p => ({ id: p.id, name: p.name, category: p.category, subType: p.sub_type || '', shortName: p.short_name || '' }));
  }

  async function fetchPorts() {
    const data = await selectAllRows('ports', 'id, name, country, location_type, city, island, uk_constituent, local_region, oceanographic_region, geographic_region, latitude, longitude, coords_verified, notes, google_maps_url, main_image_path',
      q => q.eq('is_current', true).is('deleted_at', null));
    return data.map(p => ({
      id: p.id, name: p.name, country: p.country || '', locationType: p.location_type || '',
      city: p.city || '', island: p.island || '', ukConstituent: p.uk_constituent || '',
      localRegion: p.local_region || '', oceanographicRegion: p.oceanographic_region || '', geographicRegion: p.geographic_region || '',
      latitude: p.latitude === null ? '' : p.latitude, longitude: p.longitude === null ? '' : p.longitude,
      coordsVerified: !!p.coords_verified, notes: p.notes || '', googleMapsUrl: p.google_maps_url || '',
      mainImagePath: p.main_image_path || ''
    }));
  }

  function isRealUuid(id) {
    return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  }

  async function upsertRow(table, id, row) {
    if (isRealUuid(id)) {
      const { data, error } = await client.from(table).update(row).eq('id', id).select('id').single();
      if (error) throw error;
      return data.id;
    }
    const { data, error } = await client.from(table).insert(row).select('id').single();
    if (error) throw error;
    return data.id;
  }
  async function softDeleteRow(table, id) {
    if (!isRealUuid(id)) return;
    const { error } = await client.from(table).update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  }

  async function saveVessel(v) {
    return upsertRow('vessels', v.id, {
      name: v.name, imo: v.imo || null, mmsi: v.mmsi || null, flag: v.flag || null, fitting: v.fitting || null, notes: v.notes || null,
      customer_org_id: isRealUuid(v.ownerId) ? v.ownerId : null,
      main_image_path: v.mainImagePath || null, logo_path: v.logoPath || null, track_ais: !!v.trackAis,
      callsign: v.callsign || null,
      length_m: (v.lengthM === '' || v.lengthM == null) ? null : Number(v.lengthM),
      beam_m: (v.beamM === '' || v.beamM == null) ? null : Number(v.beamM),
      draught_m: (v.draughtM === '' || v.draughtM == null) ? null : Number(v.draughtM),
      gross_tonnage: (v.grossTonnage === '' || v.grossTonnage == null) ? null : Number(v.grossTonnage),
      deadweight_tonnes: (v.deadweightTonnes === '' || v.deadweightTonnes == null) ? null : Number(v.deadweightTonnes),
      year_built: (v.yearBuilt === '' || v.yearBuilt == null) ? null : parseInt(v.yearBuilt, 10)
    });
  }
  async function deleteVessel(id) { return softDeleteRow('vessels', id); }

  async function saveOrganization(o, role) {
    let roles = [role];
    if (isRealUuid(o.id)) {
      const { data: existing, error: fetchError } = await client.from('organizations').select('roles').eq('id', o.id).single();
      if (fetchError) throw fetchError;
      roles = Array.from(new Set([...(existing.roles || []), role]));
    }
    const a = o.address || {};
    const row = {
      name: o.name, roles: roles,
      address_line1: a.line1 || null, address_line2: a.line2 || null,
      city: a.city || null, postal_code: a.postalCode || null, country: a.country || null,
      vat_number: o.vatNumber || null, notes: o.notes || null,
      logo_path: o.logoPath || null
    };
    return upsertRow('organizations', o.id, row);
  }
  async function deleteOrganization(id, role) {
    if (!isRealUuid(id)) return;
    const { data: existing, error: fetchError } = await client.from('organizations').select('roles').eq('id', id).single();
    if (fetchError) throw fetchError;
    const remainingRoles = (existing.roles || []).filter(r => r !== role);
    if (remainingRoles.length) {
      const { error } = await client.from('organizations').update({ roles: remainingRoles }).eq('id', id);
      if (error) throw error;
    } else {
      return softDeleteRow('organizations', id);
    }
  }

  async function saveProduct(p) {
    return upsertRow('products', p.id, { name: p.name, category: p.category, sub_type: p.subType || null, short_name: p.shortName || null });
  }
  async function deleteProduct(id) { return softDeleteRow('products', id); }

  async function savePort(p) {
    return upsertRow('ports', p.id, {
      name: p.name, country: p.country || null, location_type: p.locationType || null,
      city: p.city || null, island: p.island || null, uk_constituent: p.ukConstituent || null,
      local_region: p.localRegion || null, oceanographic_region: p.oceanographicRegion || null, geographic_region: p.geographicRegion || null,
      latitude: (p.latitude === '' || p.latitude === null || p.latitude === undefined) ? null : Number(p.latitude),
      longitude: (p.longitude === '' || p.longitude === null || p.longitude === undefined) ? null : Number(p.longitude),
      notes: p.notes || null, google_maps_url: p.googleMapsUrl || null,
      main_image_path: p.mainImagePath || null
    });
  }
  async function deletePort(id) { return softDeleteRow('ports', id); }

  const FETCHERS = {
    'ql-vessels': fetchVessels, 'ql-registered-owners': fetchOwners,
    'ql-suppliers': fetchSuppliers, 'ql-products': fetchProducts, 'ql-ports': fetchPorts,
    'ql-agents': fetchAgents, 'ql-notes': fetchQuoteNotes
  };

  async function loadReferenceData(key, seed) {
    const fetcher = FETCHERS[key];
    if (!fetcher) return null;
    if (navigator.onLine) {
      try {
        const rows = await fetcher();
        if (rows && rows.length) { await cacheSet(key, rows); return rows; }
      } catch (e) { console.warn('TS: Supabase fetch failed for', key, '— falling back to cache', e); }
    }
    const cached = await cacheGet(key);
    if (cached && cached.length) return cached;
    return JSON.parse(JSON.stringify(seed));
  }

  function buildSetNewPasswordForm(container, email, onDone) {
    container.innerHTML = '<div style="font-weight:700;font-size:18px;margin-bottom:16px;color:#0F2A3F;">Enter your reset code</div>' +
      '<div id="tsRecoveryError" style="color:#B3492E;font-size:13px;margin-bottom:8px;display:none;"></div>' +
      '<div style="font-size:12.5px;color:#4B6072;margin-bottom:10px;">Check your email (' + email.replace(/[<>]/g, '') + ') for a 6-digit code.</div>' +
      '<input id="tsResetCode" type="text" inputmode="numeric" placeholder="6-digit code" required style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:10px;border:1px solid #DAD3C1;border-radius:4px;letter-spacing:2px;">' +
      '<input id="tsNewPassword" type="password" placeholder="New password" autocomplete="new-password" required minlength="6" style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:10px;border:1px solid #DAD3C1;border-radius:4px;">' +
      '<input id="tsNewPasswordConfirm" type="password" placeholder="Confirm new password" autocomplete="new-password" required minlength="6" style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:14px;border:1px solid #DAD3C1;border-radius:4px;">' +
      '<button type="button" id="tsRecoverySubmit" style="width:100%;padding:10px;background:#0F5C6E;color:#fff;border:none;border-radius:4px;font-weight:600;cursor:pointer;">Set password</button>';

    const errBox = container.querySelector('#tsRecoveryError');
    const submitBtn = container.querySelector('#tsRecoverySubmit');

    submitBtn.addEventListener('click', async () => {
      errBox.style.display = 'none';
      const code = container.querySelector('#tsResetCode').value.trim();
      const pw = container.querySelector('#tsNewPassword').value;
      const pw2 = container.querySelector('#tsNewPasswordConfirm').value;
      if (pw !== pw2) { errBox.textContent = 'Passwords do not match.'; errBox.style.display = 'block'; return; }
      submitBtn.textContent = 'Saving…';
      submitBtn.disabled = true;
      try {
        const { error: verifyError } = await client.auth.verifyOtp({ email, token: code, type: 'recovery' });
        if (verifyError) throw verifyError;
        const { error: updateError } = await client.auth.updateUser({ password: pw });
        if (updateError) throw updateError;
        onDone();
      } catch (e) {
        errBox.textContent = e.message || 'Could not verify that code. Check it and try again, or request a new one.';
        errBox.style.display = 'block';
        submitBtn.textContent = 'Set password';
        submitBtn.disabled = false;
      }
    });
  }

  function buildLoginOverlay() {
    const el = document.createElement('div');
    el.id = 'tsLoginOverlay';
    el.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;' +
      'z-index:99999;font-family:sans-serif;' +
      'background-image: linear-gradient(rgba(6,12,30,0.55), rgba(6,12,30,0.55)), var(--hero-image, none), linear-gradient(160deg, #0A1A3A 0%, #14264A 55%, #0A2E38 100%);' +
      'background-size: cover; background-position: center;';
    const card = document.createElement('div');
    card.id = 'tsLoginCard';
    card.style.cssText = 'background:#fff;padding:32px;border-radius:8px;width:300px;box-shadow:0 8px 32px rgba(0,0,0,.4);';
    el.appendChild(card);
    document.body.appendChild(el);

    function renderLoginForm() {
      card.innerHTML = '<form id="tsLoginForm">' +
        '<div style="font-weight:700;font-size:18px;margin-bottom:16px;color:#0F2A3F;">Trade System login</div>' +
        '<div id="tsLoginError" style="color:#B3492E;font-size:13px;margin-bottom:8px;display:none;"></div>' +
        '<div id="tsLoginInfo" style="color:#2E7D53;font-size:13px;margin-bottom:8px;display:none;"></div>' +
        '<input id="tsLoginEmail" type="email" placeholder="Email" autocomplete="username" required style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:10px;border:1px solid #DAD3C1;border-radius:4px;">' +
        '<input id="tsLoginPassword" type="password" placeholder="Password" autocomplete="current-password" required style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:10px;border:1px solid #DAD3C1;border-radius:4px;">' +
        '<button type="submit" id="tsLoginSubmit" style="width:100%;padding:10px;background:#0F5C6E;color:#fff;border:none;border-radius:4px;font-weight:600;cursor:pointer;">Sign in</button>' +
        '<div style="text-align:center;margin-top:10px;"><a href="#" id="tsForgotLink" style="font-size:12.5px;color:#0F5C6E;text-decoration:underline;cursor:pointer;">Forgot password?</a></div>' +
        '<div style="font-size:12px;color:#4B6072;margin-top:12px;">You will stay signed in on this device after your first login, including offline.</div>' +
        '</form>';

      const form = card.querySelector('#tsLoginForm');
      const errBox = card.querySelector('#tsLoginError');
      const infoBox = card.querySelector('#tsLoginInfo');
      const submitBtn = card.querySelector('#tsLoginSubmit');
      const forgotLink = card.querySelector('#tsForgotLink');

      forgotLink.addEventListener('click', async (ev) => {
        ev.preventDefault();
        errBox.style.display = 'none';
        const email = card.querySelector('#tsLoginEmail').value.trim();
        if (!email) {
          errBox.textContent = 'Enter your email above first, then click "Forgot password?" again.';
          errBox.style.display = 'block';
          return;
        }
        if (!navigator.onLine) {
          errBox.textContent = 'No connection — connect to the internet to reset your password.';
          errBox.style.display = 'block';
          return;
        }
        forgotLink.textContent = 'Sending…';
        try {
          const { error } = await client.auth.resetPasswordForEmail(email);
          if (error) throw error;
          renderCodeForm(email);
        } catch (e) {
          errBox.textContent = e.message || 'Could not send reset email.';
          errBox.style.display = 'block';
          forgotLink.textContent = 'Forgot password?';
        }
      });

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errBox.style.display = 'none';
        infoBox.style.display = 'none';
        submitBtn.textContent = 'Signing in…';
        submitBtn.disabled = true;
        const email = card.querySelector('#tsLoginEmail').value.trim();
        const password = card.querySelector('#tsLoginPassword').value;
        try {
          const { error } = await client.auth.signInWithPassword({ email, password });
          if (error) throw error;
          el.remove();
          resolveLogin();
        } catch (e) {
          errBox.textContent = navigator.onLine
            ? (e.message || 'Sign in failed. Check your details and try again.')
            : 'No connection, and no signed-in session on this device yet. Connect to the internet for your first sign-in.';
          errBox.style.display = 'block';
          submitBtn.textContent = 'Sign in';
          submitBtn.disabled = false;
        }
      });
    }

    function renderCodeForm(email) {
      buildSetNewPasswordForm(card, email, () => {
        el.remove();
        resolveLogin();
      });
    }

    let resolveLogin;
    const promise = new Promise((resolve) => { resolveLogin = resolve; });
    renderLoginForm();
    return promise;
  }

  async function requireLogin() {
    const { data: { session } } = await client.auth.getSession();
    if (session) return session;
    await buildLoginOverlay();
    return client.auth.getSession();
  }

  async function signOut() {
    await client.auth.signOut();
    location.reload();
  }

  let badgeStyleInjected = false;
  function injectBadgeStyle() {
    if (badgeStyleInjected) return;
    badgeStyleInjected = true;
    const style = document.createElement('style');
    style.textContent = '.ts-user-badge{display:flex;align-items:center;gap:10px;font-family:inherit;}' +
      '.ts-user-badge .ts-user-email{font-size:12.5px;color:rgba(255,255,255,0.85);}' +
      '.ts-user-badge .ts-user-signout{background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.3);' +
      'color:#fff;padding:6px 13px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;' +
      'text-transform:uppercase;letter-spacing:0.03em;font-family:inherit;}' +
      '.ts-user-badge .ts-user-signout:hover{background:rgba(255,255,255,0.24);}';
    document.head.appendChild(style);
  }

  function mountUserBadge(containerId) {
    const container = document.getElementById(containerId);
    if (!container) { console.warn('TS: mountUserBadge could not find #' + containerId); return; }
    injectBadgeStyle();
    const el = document.createElement('div');
    el.className = 'ts-user-badge';
    el.innerHTML = '<span class="ts-user-email"></span><button type="button" class="ts-user-signout">Sign out</button>';
    container.appendChild(el);
    el.querySelector('.ts-user-signout').addEventListener('click', signOut);
    client.auth.getUser().then(({ data }) => {
      const email = data && data.user && data.user.email;
      el.querySelector('.ts-user-email').textContent = email || '';
    });
    return el;
  }

  global.TS = {
    getClient: () => client, requireLogin, signOut, mountUserBadge, loadReferenceData, fetchContacts, saveContact, deleteContact, setContactDefault,
    saveVessel, deleteVessel, saveOrganization, deleteOrganization, saveProduct, deleteProduct, savePort, deletePort,
    saveOperationalNote, deleteOperationalNote,
    nextOrderNumber, nextQuoteRef, saveOrder, loadOrder, listOrders, deleteOrder, markOrderStatus, updateOrderPaymentInfo, fetchAppAssets, fetchUserPreferences, saveUserPreferences,
    saveInvoicePdf, getInvoicePdfUrl, uploadSupplierInvoiceFile, getSupplierInvoiceFileUrl, removeSupplierInvoiceFile, getItemImageUrl, uploadItemImage, uploadSpecSheet, getSpecSheetUrl, getSupplierSpecSheets, getVesselDeals, getSupplierDeals, uploadVesselDocument, getVesselDocumentUrl, getVesselDocuments, removeVesselDocument, getVesselPositions, getSystemAlerts, acknowledgeAlert, selectAllRows
  };
})(window);
