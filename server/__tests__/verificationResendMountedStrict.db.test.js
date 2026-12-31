'use strict';
jest.unmock('pg');
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),verificationResendReads:true}));
require('./helpers/verificationResendMountedFixture').verificationResendMountedSuite({strict:true});
