import React from 'react';
import {
  Briefcase, UtensilsCrossed, ShoppingBag, ShoppingCart, ClipboardList, Home, UserRound, Search, CalendarDays,
  Truck, Store, Users, BookOpen, Wallet, Building2, HeartHandshake, Languages, Sparkles,
} from 'lucide-react';

// One icon and tint per sector for the new-user home and the admin preview.
const ICONS = {
  customer_jobs: [Briefcase, 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'],
  food: [ShoppingBag, 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300'],
  helper: [UserRound, 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'],
  product_marketplace: [ShoppingCart, 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'],
  household_life: [Home, 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300'],
  careers: [ClipboardList, 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'],
  discover: [Search, 'bg-slate-100 text-slate-700 dark:bg-white/5 dark:text-slate-300'],
  calendar: [CalendarDays, 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'],
  local_delivery: [Truck, 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'],
  logistics: [Truck, 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'],
  business_owner: [Store, 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'],
  restaurant_owner: [UtensilsCrossed, 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300'],
  careers_team: [Users, 'bg-violet-100 text-violet-700'],
  learn: [BookOpen, 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'],
  oxsteed_credit: [Wallet, 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300'],
  property_manager: [Building2, 'bg-slate-100 text-slate-700 dark:bg-white/5 dark:text-slate-300'],
  partner_affiliate: [HeartHandshake, 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'],
  translator: [Languages, 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'],
};

export default function SectorIcon({ sectorKey, size = 'md' }) {
  const [Icon, tint] = ICONS[sectorKey] || [Sparkles, 'bg-slate-100 text-slate-700 dark:bg-white/5 dark:text-slate-300'];
  const box = size === 'sm' ? 'h-7 w-7 rounded-lg' : 'h-10 w-10 rounded-xl';
  const icon = size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5';
  return (
    <span className={`grid shrink-0 place-items-center ${box} ${tint}`} aria-hidden="true">
      <Icon className={icon} />
    </span>
  );
}
