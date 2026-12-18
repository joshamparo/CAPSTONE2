import { createContext } from 'react';

// Only populated after the route boundary verifies the current bearer token
// and OTP session cookie. Kept in memory for this mounted patient route.
export default createContext(null);
