const axios = require('axios');

function normalizeGstRecord(raw, fallbackGstin = '') {
  if (!raw || typeof raw !== 'object') return null;

  // Handle GSTZen validator response shape: { status: 1, gstin, valid, company_details: { ... } }
  if (raw.company_details && typeof raw.company_details === 'object') {
    const cd = raw.company_details;
    const gstin = String(raw.gstin || fallbackGstin || '').trim().toUpperCase();
    const state = String(
      cd.state_info?.name ||
      (cd.state ? String(cd.state).replace(/^\d+\s*-\s*/, '').replace(/\s+[A-Z]{2}$/, '') : '') ||
      ''
    ).trim();
    const address = String(cd.pradr?.addr || cd.primary_address || '').trim();
    const gstStatus = String(cd.company_status || (raw.valid ? 'Active' : 'Invalid / Inactive')).trim();
    return {
      gstin,
      legalName: String(cd.legal_name || '').trim(),
      tradeName: String(cd.trade_name || cd.legal_name || '').trim(),
      gstStatus,
      state,
      address,
      contact: String(cd.mobile || cd.phone || '').trim(),
      email: String(cd.email || '').trim(),
      linkedGstins: [],
    };
  }

  const src = raw.data && typeof raw.data === 'object' ? raw.data : raw;
  const gstin = String(src.gstin || src.gstinNo || src.gst || fallbackGstin || '').trim().toUpperCase();
  const legalName = String(src.legalName || src.lgnm || src.legal_name || src.companyName || '').trim();
  const tradeName = String(src.tradeName || src.tradeNam || src.trade_name || legalName || '').trim();
  const gstStatus = String(src.gstStatus || src.sts || src.status || '').trim();

  let address = '';
  if (typeof src.address === 'string') {
    address = src.address.trim();
  } else if (src.pradr?.adr) {
    address = String(src.pradr.adr).trim();
  } else if (src.pradr?.addr && typeof src.pradr.addr === 'object') {
    const a = src.pradr.addr;
    address = [a.bno, a.bnm, a.st, a.loc, a.dst, a.stcd, a.pncd].filter(Boolean).join(', ');
  }

  const state = String(
    src.state ||
    src.stateName ||
    src.pradr?.addr?.stcd ||
    src.stcd ||
    ''
  ).trim();

  const contact = String(src.contact || src.mobile || src.phone || src.contactNumber || '').trim();
  const email = String(src.email || src.emailId || '').trim();

  const linkedGstins = Array.isArray(src.panGstins || src.linkedGstins || src.allGstins)
    ? (src.panGstins || src.linkedGstins || src.allGstins).map((g) => String(g).trim().toUpperCase()).filter(Boolean)
    : [];

  return {
    gstin,
    legalName,
    tradeName,
    gstStatus,
    state,
    address,
    contact,
    email,
    linkedGstins,
  };
}

/**
 * Call GSTZen Validator API (from PWP-Cement-Automation) with controlled concurrency.
 */
async function fetchViaGstZen(uniqueGstins, { gstzenApiUrl, gstzenToken, timeoutMs = 15000, onProgress = null }) {
  const results = new Map();
  const url = gstzenApiUrl || 'https://my.gstzen.in/api/gstin-validator/';
  const concurrency = 5;
  let completed = 0;

  async function processOne(gstin) {
    try {
      const response = await axios.post(
        url,
        { gstin },
        {
          headers: {
            'Content-Type': 'application/json',
            Token: gstzenToken,
          },
          timeout: Number(timeoutMs) || 15000,
        }
      );

      const d = response.data;
      if (d && d.status === 1 && d.company_details) {
        results.set(gstin, { ok: true, data: normalizeGstRecord(d, gstin) });
      } else if (d && d.valid === false) {
        results.set(gstin, {
          ok: true,
          data: {
            gstin,
            legalName: '–',
            tradeName: '–',
            gstStatus: d.message || 'Invalid / Inactive GSTIN',
            state: '–',
            address: '–',
            contact: '',
            email: '',
            linkedGstins: [],
          },
        });
      } else {
        results.set(gstin, { ok: false, error: d?.message || 'GSTZen returned unexpected response' });
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.response?.statusText || err.message || 'GSTZen timeout / error';
      results.set(gstin, { ok: false, error: msg });
    } finally {
      completed++;
      if (onProgress && (completed % 5 === 0 || completed === uniqueGstins.length)) {
        onProgress({
          status: `GSTZen API verifying (${completed} / ${uniqueGstins.length})...`,
          percent: Math.min(68, 35 + Math.round((completed / uniqueGstins.length) * 33)),
        });
      }
    }
  }

  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, uniqueGstins.length) }, async () => {
    while (cursor < uniqueGstins.length) {
      const next = uniqueGstins[cursor++];
      await processOne(next);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Fetch GST Details using configured provider ('gstzen' | 'climeto' | 'none').
 * Returns Map<gstin, { ok: boolean, data?: object, error?: string }>
 */
async function fetchBulkGstDetails(
  gstins = [],
  {
    provider = 'gstzen',
    gstzenApiUrl,
    gstzenToken,
    apiUrl,
    bearerToken,
    forceRefresh = false,
    timeoutMs = 15000,
    batchSize = 20,
    onProgress = null,
  } = {}
) {
  const results = new Map();
  const unique = [...new Set(gstins.map((g) => String(g || '').trim().toUpperCase()).filter(Boolean))];
  if (unique.length === 0) return results;

  if (provider === 'none') {
    for (const g of unique) results.set(g, { ok: false, skipped: true, error: 'GST API disabled' });
    return results;
  }

  if (provider === 'gstzen') {
    if (!gstzenToken) {
      for (const g of unique) results.set(g, { ok: false, skipped: true, error: 'GSTZen token not configured' });
      return results;
    }
    return fetchViaGstZen(unique, { gstzenApiUrl, gstzenToken, timeoutMs, onProgress });
  }

  // Climeto Bulk API mode
  if (!apiUrl || !bearerToken) {
    for (const g of unique) {
      results.set(g, { ok: false, skipped: true, error: 'Climeto GST API token not configured' });
    }
    return results;
  }

  const size = Math.max(1, Math.min(50, Number(batchSize) || 20));
  for (let i = 0; i < unique.length; i += size) {
    const chunk = unique.slice(i, i + size);
    try {
      const response = await axios.post(
        apiUrl,
        {
          gstData: chunk.map((gstin) => ({ gstin })),
          forceRefresh: Boolean(forceRefresh),
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: bearerToken.startsWith('Bearer ') ? bearerToken : `Bearer ${bearerToken}`,
          },
          timeout: Number(timeoutMs) || 15000,
        }
      );

      const payload = response.data;
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.results)
        ? payload.results
        : Array.isArray(payload?.gstData)
        ? payload.gstData
        : [];

      const matchedChunk = new Set();
      for (const item of list) {
        const norm = normalizeGstRecord(item);
        if (norm && norm.gstin) {
          if (item?.error || item?.success === false) {
            results.set(norm.gstin, { ok: false, error: item.error || item.message || 'GST API item error' });
          } else {
            results.set(norm.gstin, { ok: true, data: norm });
          }
          matchedChunk.add(norm.gstin);
        }
      }
      for (const g of chunk) {
        if (!matchedChunk.has(g)) {
          results.set(g, { ok: false, error: 'No record returned by GST API' });
        }
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.response?.statusText || err.message || 'GST API timeout / error';
      for (const g of chunk) {
        results.set(g, { ok: false, error: msg });
      }
    }
  }

  return results;
}

module.exports = {
  fetchBulkGstDetails,
  normalizeGstRecord,
};
