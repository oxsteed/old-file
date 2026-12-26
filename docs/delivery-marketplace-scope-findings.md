# Logistics wave 2a — verified scope findings

The customer marketplace visual redesign does not change backend authorization, money, or trade-policy decisions.

## Warehouse and delivery dashboard count scope

logisticsWarehouseController.listDeliveryOrders allows the signed-in recipient's own records and, for authenticated reseller/franchise-buyer logistics roles, records assigned to that user. canSeeAllWarehouse(req) also grants warehouse-authorized staff the list's broader read scope. Allocation and delivery list endpoints return total from their actual visibility query.

logisticsDashboardCountsController.buyerDistributorCounts uses recipient-only or buyer-only counters for non-admins (and global for admins). It does not yet mirror assigned delivery or the broader warehouse staff read scope. A status count cannot truthfully stand in for a differently scoped list.

The converted buyer, distributor and distribution pages use the exact total returned by each list. A complete list permits exact status counts on those records; capped lists only use the aggregate status values when the list total and known scope match, otherwise show unavailable. Synthetic disagreement test: delivery list total 135, aggregate total 132; total remains 135 and in-transit count is unavailable, not a false 12 or 1.

Follow-up backend: mirror the authorized list scope for all warehouse/delivery status counters, ideally via a shared visibility helper. Verify recipient-only, assigned-reseller/franchise, warehouse staff, admin filtering, unauthorized users and capped pages.

## Recurring procurement detail/update bug

recurringProcurementService.getProgram(id,{userId,includeAll}) currently calls listPrograms({userId,includeAll,limit:1,offset:0}) then searches that single first row for id. updateProgram uses this lookup. Consequently, a legitimate authorized recurring program other than the first ordered row can return not found on detail/status update.

The UI keeps the existing API and role checks and displays the authorized program list, but does not change backend behavior. Follow-up requires an ID-specific query with the same program visibility predicate (owner, authorized sourcing request/business membership, admin includeAll), exact ID match, unrelated ID denial, authorized second/later program and update tests. No production modifications or transactions were performed for the redesign.
