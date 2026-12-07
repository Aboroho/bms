# ROMS UI workflow and implementation record

This document records how the ROMS interface maps to the version 3.0 UI workflow specification, what each implementation milestone changes, and which external/runtime checks remain environment-dependent.

The existing business SRS remains the authority for calculations, permissions, accounting and transaction integrity. The UI specification controls navigation, layout and interaction. Where the existing implementation conflicts with the current specification, the current specification takes priority.

## Milestone 1 — Application shell, navigation and global search

Status: implemented; commit created separately for this milestone.

### Navigation

The primary sidebar is now organised into the requested operational groups:

- Overview
- Orders
- Catalog
- Purchasing
- People
- Payments
- Accounting
- Insights
- Administration

Returns, exchanges and refunds do not have a primary sidebar destination. They belong to the original order details workspace.

The desktop sidebar can be collapsed to an icon rail. Its state and the expanded/collapsed state of navigation groups are retained in browser local storage, so navigating does not unexpectedly reset the operator's workspace. The mobile drawer and five-destination bottom navigation remain available.

The header now contains:

- mobile navigation control;
- desktop sidebar collapse/expand control;
- ROMS home link;
- automatic breadcrumbs, using the most specific matching destination;
- global search;
- current-store selector;
- notifications;
- user/profile/logout menu.

Breadcrumbs are derived from the actual route. For example, `/orders/new` is `Orders → Create Order`, while `/orders/<id>` is `Orders → Order List → <record>`.

### Global search

The header search opens a keyboard-accessible dialog and supports `Ctrl+K` / `Command+K`. It queries the real database after two characters are entered and groups results by record type.

Implemented record types:

- orders (order number, customer, phone and variant SKU);
- customers (name, phone and customer code);
- products and variants (title, base SKU, variant SKU, barcode and variant name);
- suppliers;
- purchases;
- Steadfast courier payments;
- courier consignments/tracking references;
- return references.

`GET /api/search` performs authorization independently for each entity. Store-restricted users are scoped in the database query for orders, purchases, courier consignments, payments and returns. Results never disclose records from a module the user cannot read. Opening a result navigates to its real details page.

### Behaviour and quality

- Search has explicit loading, empty, no-results and error states.
- Requests are debounced and superseded requests are aborted.
- Search results respect backend permissions rather than relying on menu visibility.
- Navigation tests now verify the most-specific breadcrumb and the absence of a primary returns/exchanges menu.
- Page-authorisation tests recognise the shared report gate used by report pages and preserve the personal, session-only notification screen.

### Verification

Run for this milestone:

```bash
npm run verify:all
npm run build
```

Live browser/database verification requires `DATABASE_URL` and a seeded database, as described in the README. No fake search results are used when the database is unavailable.
