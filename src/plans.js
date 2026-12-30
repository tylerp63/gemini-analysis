"use strict";

// The one list of plans. The server enforces it, the Stripe setup script creates it,
// and tests/billing.test.js checks that the public pages quote the same numbers.
const FREE = { id: "free", name: "Free", price: 0, matches: 1 };
const PAID = [
  { id: "team", name: "Team", price: 49, matches: 10, lookupKey: "setpoint_team_monthly" },
  { id: "club", name: "Club", price: 179, matches: 40, lookupKey: "setpoint_club_monthly" },
];
const paidPlan = (id) => PAID.find((p) => p.id === id) || null;

module.exports = { FREE, PAID, paidPlan };
