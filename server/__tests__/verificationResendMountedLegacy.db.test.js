'use strict';
jest.unmock('pg');
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
// Prove the previous source configuration explicitly as a rollback fixture.
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),verificationResendReads:false,recoveryReads:false}));
require('./helpers/verificationResendMountedFixture').verificationResendMountedSuite({strict:false});
