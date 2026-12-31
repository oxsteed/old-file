'use strict';
jest.unmock('pg');
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
// Exact preceding scoped-resend release configuration. Retain actual
// resend selection, mock only recovery OFF for the rollback consumer proof.
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),recoveryReads:false}));
require('./helpers/verificationResendMountedFixture').verificationResendMountedSuite({strict:true,recovery:false,consumerOnly:true});
