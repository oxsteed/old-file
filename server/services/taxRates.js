'use strict';

// State sales tax rates (US) - can be loaded from database
const US_STATE_TAX_RATES = {
  'AL': 0.04,  'AK': 0.00,  'AZ': 0.056, 'AR': 0.065, 'CA': 0.0725,
  'CO': 0.029, 'CT': 0.065, 'DE': 0.00,  'FL': 0.06,  'GA': 0.04,
  'HI': 0.04,  'ID': 0.06,  'IL': 0.0625,'IN': 0.07,  'IA': 0.06,
  'KS': 0.065, 'KY': 0.06,  'LA': 0.045, 'ME': 0.055, 'MD': 0.06,
  'MA': 0.0625,'MI': 0.06,  'MN': 0.0685,'MS': 0.07,  'MO': 0.0725,
  'MT': 0.00,  'NE': 0.055, 'NV': 0.0685,'NH': 0.00,  'NJ': 0.0625,
  'NM': 0.0525,'NY': 0.04,  'NC': 0.045, 'ND': 0.05,  'OH': 0.0575,
  'OK': 0.045, 'OR': 0.00,  'PA': 0.06,  'RI': 0.07,  'SC': 0.06,
  'SD': 0.045, 'TN': 0.0925,'TX': 0.0625,'UT': 0.0595,'VT': 0.06,
  'VA': 0.0525,'WA': 0.065, 'WV': 0.06,  'WI': 0.05,  'WY': 0.04,
  'DC': 0.0575
};

module.exports = { US_STATE_TAX_RATES };
