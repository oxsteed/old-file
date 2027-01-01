# Local delivery operational pricing review

The existing USD point-to-point calculator remains the source of truth.
The independently reviewed operational policy can configure the minimum
and base fare, included mileage and extra-mile rate, package surcharges,
weight caps (never above the existing physical hard ceiling), same-day
and rush multipliers, default bounded demand multiplier, driver share and
minimum payout, and quote validity. Basis points are integers; reviewed
service/demand multipliers and driver share use integer cent rounding.
The separately reviewed delivery pricing registry channel still owns
the platform fee; no duplicate platform fee is introduced.

No suggested tariff is activated by this code. The shared default-off
operational pricing gate and effective reviewed revision apply only to
new server-side estimates and quotes. Customer input cannot set the
policy or surcharge. The admin calculator is explicitly an illustration
of the delivery subtotal and driver payout; platform fees, tolls, and
parking are not included and it does not report a bookable customer total.

A valid quote reuse returns its exact persisted route, total, driver payout,
price breakdown, policy version, and expiration, not a recomputed result
with an old quote ID. The booking transaction uses those stored terms;
the payout workflow accrues the job's pinned payout. New activation is
not retroactive to an existing quote or job. The displayed reviewed
weight caps follow the actual server result. The US/USD service scope and
existing route, identity, payment, and custody gates are unchanged.
