'use strict';
jest.unmock('pg');
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
require('./helpers/verificationResendMountedFixture').verificationResendMountedSuite({strict:true,recovery:true});
