/**
 * Section 4 Registration Types Master & Section 8 EPR Eligibility Rule Matrix
 */

const REGISTRATION_TYPES = [
  { id: 'pibo_producer', module: 'PIBO', name: 'PIBO – Producer', label: 'Producer', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'pibo_importer', module: 'PIBO', name: 'PIBO – Importer', label: 'Importer', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'pibo_brand_owner', module: 'PIBO', name: 'PIBO – Brand Owner (Large and Medium)', label: 'Brand Owner (Large and Medium)', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'simp_seller', module: 'SIMP', name: 'SIMP – Seller of Raw Material', label: 'Seller of Raw Material', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'simp_importer', module: 'SIMP', name: 'SIMP – Importer of Raw Material', label: 'Importer of Raw Material', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'simp_manufacturer', module: 'SIMP', name: 'SIMP – Manufacturer of Raw Material', label: 'Manufacturer of Raw Material', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'simp_producer', module: 'SIMP', name: 'SIMP – Producer (Small and Micro)', label: 'Producer (Small and Micro)', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'pwp_recycler', module: 'PWP', name: 'PWP – Recycler', label: 'Recycler', enabledAsClient: true, enabledAsCounterparty: true },
  { id: 'pwp_coprocessor', module: 'PWP', name: 'PWP – Co-processor', label: 'Co-processor', enabledAsClient: false, enabledAsCounterparty: true },
  { id: 'pwp_wte', module: 'PWP', name: 'PWP – Waste to Energy', label: 'Waste to Energy', enabledAsClient: false, enabledAsCounterparty: true },
  { id: 'pwp_wto', module: 'PWP', name: 'PWP – Waste to Oil', label: 'Waste to Oil', enabledAsClient: false, enabledAsCounterparty: true },
];

const ELIGIBLE = 'EPR Eligible';
const NOT_ELIGIBLE = 'EPR Not Eligible';
const REVIEW = 'Review Required';
const NOT_APPLICABLE = 'Not Applicable';
const TBC = 'To Be Confirmed';
const NOT_REGISTERED = 'Not Registered';

/**
 * Default Section 8 EPR Eligibility Rule Matrix (8.2 to 8.10).
 * Structure: matrix[clientTypeName][transactionType][counterpartyTypeName] = result
 * Transaction types: 'Purchase', 'Sales', 'Scrap Sales'
 */
function buildDefaultEligibilityMatrix() {
  const producerLike = {
    Purchase: {
      'PIBO – Producer': ELIGIBLE,
      'PIBO – Importer': NOT_ELIGIBLE,
      'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
      'SIMP – Seller of Raw Material': ELIGIBLE,
      'SIMP – Importer of Raw Material': ELIGIBLE,
      'SIMP – Manufacturer of Raw Material': ELIGIBLE,
      'SIMP – Producer (Small and Micro)': ELIGIBLE,
      'PWP – Recycler': ELIGIBLE,
      'PWP – Co-processor': NOT_ELIGIBLE,
      'PWP – Waste to Energy': NOT_ELIGIBLE,
      'PWP – Waste to Oil': NOT_ELIGIBLE,
    },
    Sales: {
      'PIBO – Producer': ELIGIBLE,
      'PIBO – Importer': NOT_ELIGIBLE,
      'PIBO – Brand Owner (Large and Medium)': ELIGIBLE,
      'SIMP – Seller of Raw Material': NOT_ELIGIBLE,
      'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
      'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
      'SIMP – Producer (Small and Micro)': ELIGIBLE,
      'PWP – Recycler': NOT_ELIGIBLE,
      'PWP – Co-processor': NOT_ELIGIBLE,
      'PWP – Waste to Energy': NOT_ELIGIBLE,
      'PWP – Waste to Oil': NOT_ELIGIBLE,
    },
    'Scrap Sales': scrapSalesRow(),
  };

  function scrapSalesRow() {
    return {
      'PIBO – Producer': NOT_ELIGIBLE,
      'PIBO – Importer': NOT_ELIGIBLE,
      'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
      'SIMP – Seller of Raw Material': NOT_ELIGIBLE,
      'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
      'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
      'SIMP – Producer (Small and Micro)': NOT_ELIGIBLE,
      'PWP – Recycler': ELIGIBLE,
      'PWP – Co-processor': REVIEW,
      'PWP – Waste to Energy': REVIEW,
      'PWP – Waste to Oil': REVIEW,
    };
  }

  function allOf(val) {
    const out = {};
    REGISTRATION_TYPES.forEach((t) => {
      out[t.name] = val;
    });
    return out;
  }

  return {
    // 8.2 PIBO – Producer
    'PIBO – Producer': JSON.parse(JSON.stringify(producerLike)),

    // 8.3 SIMP – Producer (Small and Micro)
    'SIMP – Producer (Small and Micro)': JSON.parse(JSON.stringify(producerLike)),

    // 8.4 PIBO – Importer
    'PIBO – Importer': {
      Purchase: allOf(NOT_ELIGIBLE),
      Sales: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': ELIGIBLE,
        'SIMP – Seller of Raw Material': NOT_ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': NOT_ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.5 PIBO – Brand Owner (Large and Medium)
    'PIBO – Brand Owner (Large and Medium)': {
      Purchase: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
        'SIMP – Seller of Raw Material': NOT_ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      Sales: allOf(NOT_APPLICABLE),
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.6 SIMP – Seller of Raw Material
    'SIMP – Seller of Raw Material': {
      Purchase: {
        'PIBO – Producer': NOT_ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': ELIGIBLE,
        'SIMP – Producer (Small and Micro)': NOT_ELIGIBLE,
        'PWP – Recycler': ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      Sales: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': NOT_ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.7 SIMP – Importer of Raw Material
    'SIMP – Importer of Raw Material': {
      Purchase: allOf(NOT_ELIGIBLE),
      Sales: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': NOT_ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.8 SIMP – Manufacturer of Raw Material
    'SIMP – Manufacturer of Raw Material': {
      Purchase: allOf(TBC),
      Sales: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': NOT_ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': NOT_ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.9 PWP – Recycler
    'PWP – Recycler': {
      Purchase: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': REVIEW,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      Sales: {
        'PIBO – Producer': ELIGIBLE,
        'PIBO – Importer': NOT_ELIGIBLE,
        'PIBO – Brand Owner (Large and Medium)': ELIGIBLE,
        'SIMP – Seller of Raw Material': ELIGIBLE,
        'SIMP – Importer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Manufacturer of Raw Material': NOT_ELIGIBLE,
        'SIMP – Producer (Small and Micro)': ELIGIBLE,
        'PWP – Recycler': NOT_ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      'Scrap Sales': scrapSalesRow(),
    },

    // 8.10 PWP – Waste to Energy & Waste to Oil (On Hold skeleton)
    'PWP – Waste to Energy': {
      Purchase: {
        'PIBO – Producer': REVIEW,
        'PIBO – Importer': REVIEW,
        'PIBO – Brand Owner (Large and Medium)': REVIEW,
        'SIMP – Seller of Raw Material': REVIEW,
        'SIMP – Importer of Raw Material': REVIEW,
        'SIMP – Manufacturer of Raw Material': REVIEW,
        'SIMP – Producer (Small and Micro)': REVIEW,
        'PWP – Recycler': ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      Sales: allOf(NOT_APPLICABLE),
      'Scrap Sales': allOf(NOT_APPLICABLE),
    },
    'PWP – Waste to Oil': {
      Purchase: {
        'PIBO – Producer': REVIEW,
        'PIBO – Importer': REVIEW,
        'PIBO – Brand Owner (Large and Medium)': REVIEW,
        'SIMP – Seller of Raw Material': REVIEW,
        'SIMP – Importer of Raw Material': REVIEW,
        'SIMP – Manufacturer of Raw Material': REVIEW,
        'SIMP – Producer (Small and Micro)': REVIEW,
        'PWP – Recycler': ELIGIBLE,
        'PWP – Co-processor': NOT_ELIGIBLE,
        'PWP – Waste to Energy': NOT_ELIGIBLE,
        'PWP – Waste to Oil': NOT_ELIGIBLE,
      },
      Sales: allOf(NOT_APPLICABLE),
      'Scrap Sales': allOf(NOT_APPLICABLE),
    },
  };
}

/**
 * Normalize raw entity type strings (from Base Excel or portal) to canonical Section 4 name.
 */
function normalizeRegistrationType(raw) {
  if (!raw && raw !== 0) return 'PIBO – Producer';
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'producer' || s === 'pibo – producer' || s === 'pibo - producer') {
    return 'PIBO – Producer';
  }
  if (s === '2' || s === 'importer' || s === 'pibo – importer' || s === 'pibo - importer') {
    return 'PIBO – Importer';
  }
  if (
    s === '3' ||
    s === 'brand owner' ||
    s === 'brand_owner' ||
    s === 'brandowner' ||
    s.includes('brand owner')
  ) {
    return 'PIBO – Brand Owner (Large and Medium)';
  }
  if (s.includes('seller of raw material')) return 'SIMP – Seller of Raw Material';
  if (s.includes('importer of raw material')) return 'SIMP – Importer of Raw Material';
  if (s.includes('manufacturer of raw material')) return 'SIMP – Manufacturer of Raw Material';
  if (s.includes('small and micro') || s.includes('simp – producer') || s.includes('simp - producer')) {
    return 'SIMP – Producer (Small and Micro)';
  }
  if (s.includes('recycler')) return 'PWP – Recycler';
  if (s.includes('co-processor') || s.includes('coprocessor')) return 'PWP – Co-processor';
  if (s.includes('waste to energy')) return 'PWP – Waste to Energy';
  if (s.includes('waste to oil')) return 'PWP – Waste to Oil';
  return String(raw).trim();
}

const PRECEDENCE = {
  [ELIGIBLE]: 4,
  [REVIEW]: 3,
  [TBC]: 2,
  [NOT_ELIGIBLE]: 1,
  [NOT_APPLICABLE]: 0,
  [NOT_REGISTERED]: -1,
};

function pickHigherPrecedence(a, b) {
  return (PRECEDENCE[a] ?? -1) >= (PRECEDENCE[b] ?? -1) ? a : b;
}

/**
 * Normalize Transaction Type label ('Purchase', 'Sales', 'Scrap Sales')
 */
function normalizeTransactionType(tx) {
  const s = String(tx || '').trim().toLowerCase();
  if (s.includes('scrap')) return 'Scrap Sales';
  if (s.includes('sale')) return 'Sales';
  return 'Purchase';
}

/**
 * Determine allowed Transaction Types & display labels for a client's registration types.
 * - Brand Owner: Purchase accepted (Sales NOT accepted)
 * - Importer: Sales accepted (Purchase NOT accepted)
 * - Producer / others: Purchase & Sales accepted
 */
function getAllowedTransactionTypes(clientTypes = []) {
  const types = Array.isArray(clientTypes) && clientTypes.length ? clientTypes : ['PIBO – Producer'];
  const allBrandOwnerOrWte = types.every(
    (t) =>
      t === 'PIBO – Brand Owner (Large and Medium)' ||
      t === 'PWP – Waste to Energy' ||
      t === 'PWP – Waste to Oil'
  );
  const allImporter = types.every(
    (t) => t === 'PIBO – Importer' || t === 'SIMP – Importer of Raw Material'
  );
  const anyPibo = types.some((t) => t.startsWith('PIBO'));

  const list = [];
  if (!allImporter) {
    list.push({ value: 'Purchase', label: 'Purchase' });
  }
  if (!allBrandOwnerOrWte) {
    list.push({
      value: 'Sales',
      label: anyPibo ? 'Sales (Packaging)' : 'Sales',
    });
  }
  return list;
}

function isTransactionTypeAllowed(clientTypes = [], txType) {
  const normalizedTx = normalizeTransactionType(txType);
  const allowedList = getAllowedTransactionTypes(clientTypes);
  if (allowedList.some((x) => x.value === normalizedTx)) {
    return { allowed: true, reason: '' };
  }
  if (normalizedTx === 'Purchase') {
    return {
      allowed: false,
      reason: 'Purchase Excel is not accepted for Importer clients. Only Sales is accepted.',
    };
  }
  if (normalizedTx === 'Sales') {
    return {
      allowed: false,
      reason: 'Sales Excel is not accepted for Brand Owner clients. Only Purchase is accepted.',
    };
  }
  return {
    allowed: false,
    reason: `${normalizedTx} Excel is not accepted for this client entity type.`,
  };
}

/**
 * Evaluate a single counterparty registration against a client's types (union) + transaction type.
 */
function evaluateSingleRegistration(matrix, clientTypes, txType, counterpartyType) {
  const normalizedTx = normalizeTransactionType(txType);
  const normalizedCounterparty = normalizeRegistrationType(counterpartyType);
  const cTypes = Array.isArray(clientTypes) && clientTypes.length ? clientTypes : ['PIBO – Producer'];

  let best = NOT_ELIGIBLE;
  let hasAnyRule = false;
  for (const clientType of cTypes) {
    const val = matrix?.[clientType]?.[normalizedTx]?.[normalizedCounterparty];
    if (val) {
      if (!hasAnyRule) {
        best = val;
        hasAnyRule = true;
      } else {
        best = pickHigherPrecedence(best, val);
      }
    }
  }
  return best;
}

/**
 * Group an array of registration objects (each with regType) into Section 7.1 columns & overall result.
 * Multi-line format: "PIBO – Producer (2)"
 */
function evaluateRegistrationsGroup(matrix, clientTypes, txType, registrations = []) {
  const activeRegs = registrations.filter((r) => r.status !== 'Inactive / Possibly Revoked');
  if (activeRegs.length === 0) {
    return {
      eligibleText: '–',
      notEligibleText: '–',
      reviewText: '–',
      eligibleCounts: {},
      notEligibleCounts: {},
      reviewCounts: {},
      overallResult: NOT_REGISTERED,
      evaluatedDetails: registrations.map((r) => ({ ...r, eprResult: r.status === 'Inactive / Possibly Revoked' ? 'Inactive / Possibly Revoked' : NOT_REGISTERED })),
    };
  }

  const eligibleCounts = {};
  const notEligibleCounts = {};
  const reviewCounts = {};
  let overall = NOT_REGISTERED;

  const evaluatedDetails = registrations.map((r) => {
    if (r.status === 'Inactive / Possibly Revoked') {
      return { ...r, eprResult: 'Inactive / Possibly Revoked' };
    }
    const res = evaluateSingleRegistration(matrix, clientTypes, txType, r.regType);
    overall = pickHigherPrecedence(overall, res);

    if (res === ELIGIBLE) {
      eligibleCounts[r.regType] = (eligibleCounts[r.regType] || 0) + 1;
    } else if (res === REVIEW || res === TBC) {
      reviewCounts[r.regType] = (reviewCounts[r.regType] || 0) + 1;
    } else if (res === NOT_ELIGIBLE) {
      notEligibleCounts[r.regType] = (notEligibleCounts[r.regType] || 0) + 1;
    }
    return { ...r, eprResult: res };
  });

  const formatCounts = (countsObj) => {
    const entries = Object.entries(countsObj);
    if (entries.length === 0) return '–';
    return entries.map(([type, count]) => `${type} (${count})`).join('\n');
  };

  // Precedence: EPR Eligible > Review Required > EPR Not Eligible > Not Registered
  let finalOverall = NOT_REGISTERED;
  if (Object.keys(eligibleCounts).length > 0) finalOverall = ELIGIBLE;
  else if (Object.keys(reviewCounts).length > 0) finalOverall = REVIEW;
  else if (Object.keys(notEligibleCounts).length > 0) finalOverall = NOT_ELIGIBLE;
  else finalOverall = overall === NOT_APPLICABLE ? NOT_APPLICABLE : NOT_REGISTERED;

  return {
    eligibleText: formatCounts(eligibleCounts),
    notEligibleText: formatCounts(notEligibleCounts),
    reviewText: formatCounts(reviewCounts),
    eligibleCounts,
    notEligibleCounts,
    reviewCounts,
    overallResult: finalOverall,
    evaluatedDetails,
  };
}

module.exports = {
  REGISTRATION_TYPES,
  ELIGIBLE,
  NOT_ELIGIBLE,
  REVIEW,
  NOT_APPLICABLE,
  TBC,
  NOT_REGISTERED,
  buildDefaultEligibilityMatrix,
  normalizeRegistrationType,
  normalizeTransactionType,
  getAllowedTransactionTypes,
  isTransactionTypeAllowed,
  evaluateSingleRegistration,
  evaluateRegistrationsGroup,
};
