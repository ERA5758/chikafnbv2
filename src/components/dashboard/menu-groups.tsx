import {
  Armchair,
  BarChart4,
  BookOpenCheck,
  ChefHat,
  Contact2,
  Gift,
  History,
  LayoutGrid,
  Map,
  Newspaper,
  Receipt,
  Settings,
  Store,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

// Satu sumber daftar menu berkategori, dipakai sidebar desktop
// dan dock bawah di HP.
export interface MenuItem {
  view: string;
  label: string;
  icon: LucideIcon;
  roles: string[];
  tourId: string;
}

export interface MenuGroup {
  group: string;
  shortLabel: string;
  icon: LucideIcon;
  items: MenuItem[];
}

export const MENU_GROUPS: MenuGroup[] = [
  {
    group: 'Operasional',
    shortLabel: 'Operasional',
    icon: Store,
    items: [
      { view: 'overview', label: 'Overview', icon: LayoutGrid, roles: ['admin', 'cashier'], tourId: 'sidebar-overview' },
      { view: 'pos', label: 'Kasir POS', icon: Armchair, roles: ['admin', 'cashier'], tourId: 'sidebar-pos' },
      { view: 'kitchen', label: 'Dapur', icon: ChefHat, roles: ['admin', 'kitchen'], tourId: 'sidebar-kitchen' },
      { view: 'transactions', label: 'Transaksi', icon: History, roles: ['admin', 'cashier'], tourId: 'sidebar-transactions' },
    ],
  },
  {
    group: 'Manajemen',
    shortLabel: 'Manajemen',
    icon: Wallet,
    items: [
      { view: 'products', label: 'Produk (Menu)', icon: BookOpenCheck, roles: ['admin', 'cashier'], tourId: 'sidebar-products' },
      { view: 'customers', label: 'Pelanggan', icon: Contact2, roles: ['admin', 'cashier'], tourId: 'sidebar-customers' },
      { view: 'employees', label: 'Karyawan', icon: Users, roles: ['admin'], tourId: 'sidebar-employees' },
    ],
  },
  {
    group: 'Analisis & Pertumbuhan',
    shortLabel: 'Analisis',
    icon: TrendingUp,
    items: [
      { view: 'customer-analytics', label: 'Analisis Pelanggan', icon: BarChart4, roles: ['admin'], tourId: 'sidebar-customer-analytics' },
      { view: 'promotions', label: 'Promosi', icon: Gift, roles: ['admin'], tourId: 'sidebar-promotions' },
      { view: 'challenges', label: 'Tantangan', icon: Trophy, roles: ['admin'], tourId: 'sidebar-challenges' },
      { view: 'ai-business-plan', label: 'AI Business Plan', icon: Map, roles: ['admin'], tourId: 'sidebar-ai-business-plan' },
    ],
  },
  {
    group: 'Pengaturan Toko',
    shortLabel: 'Pengaturan',
    icon: Settings,
    items: [
      { view: 'receipt-settings', label: 'Pengaturan Struk', icon: Receipt, roles: ['admin'], tourId: 'sidebar-receipt-settings' },
      { view: 'catalog', label: 'Katalog Publik', icon: Newspaper, roles: ['admin'], tourId: 'sidebar-catalog' },
    ],
  },
];
