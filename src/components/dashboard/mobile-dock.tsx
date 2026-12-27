'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  CircleDollarSign,
  LogOut,
  Moon,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { useAuth } from '@/contexts/auth-context';
import { MENU_GROUPS } from '@/components/dashboard/menu-groups';
import { Dialog } from '@/components/ui/dialog';
import { TopUpDialog } from '@/components/dashboard/top-up-dialog';
import { cn } from '@/lib/utils';

// Dock menu bawah khusus HP/tablet kecil: ikon saja tanpa label
// teks terlihat (pola UI bersih); aria-label + title tetap ada.
// Ketuk kategori untuk membuka daftar menunya di atas dock.
export function MobileDock({ pradanaTokenBalance }: { pradanaTokenBalance: number }) {
  const { currentUser, activeStore, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [openGroup, setOpenGroup] = React.useState<string | null>(null);
  const [isTopUpOpen, setIsTopUpOpen] = React.useState(false);

  const defaultView = currentUser?.role === 'kitchen' ? 'kitchen' : currentUser?.role === 'admin' ? 'overview' : 'pos';
  const currentView = searchParams.get('view') || defaultView;

  if (!currentUser) return null;

  // Grup Pengaturan Toko selalu ditampilkan walau itemnya khusus
  // admin: panelnya memuat Tema + Keluar, dan kasir/dapur tidak
  // punya menu admin sehingga tanpa ini tombol Keluar hilang.
  const groups = MENU_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(currentUser.role)),
  })).filter((group) => group.items.length > 0 || group.group === 'Pengaturan Toko');

  const navigate = (view: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (view !== 'pos') {
      params.delete('tableId');
      params.delete('tableName');
    }
    params.set('view', view);
    setOpenGroup(null);
    router.push(`${pathname}?${params.toString()}`);
  };

  const activeGroup = groups.find((group) => group.items.some((item) => item.view === currentView));
  const sheetGroup = groups.find((group) => group.group === openGroup);

  return (
    <>
      {sheetGroup && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setOpenGroup(null)}>
          <div
            className="absolute inset-x-3 bottom-24 rounded-2xl border bg-background p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="font-headline text-lg tracking-wide">{sheetGroup.group}</p>
                <p className="text-xs text-muted-foreground">
                  {activeStore?.name} · {currentUser.name} ({currentUser.role})
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup menu"
                className="rounded-full p-2 hover:bg-muted"
                onClick={() => setOpenGroup(null)}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {sheetGroup.items.map((item) => (
                <button
                  key={item.view}
                  type="button"
                  aria-label={item.label}
                  title={item.label}
                  aria-current={currentView === item.view ? 'page' : undefined}
                  onClick={() => navigate(item.view)}
                  className={cn(
                    'relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-4',
                    currentView === item.view
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'hover:bg-muted',
                  )}
                >
                  <item.icon className="h-6 w-6" aria-hidden="true" />
                  {currentView === item.view && (
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                  )}
                </button>
              ))}
              {sheetGroup.group === 'Pengaturan Toko' && (
                <>
                  <button
                    type="button"
                    aria-label="Pengaturan"
                    title="Pengaturan"
                    aria-current={currentView === 'settings' ? 'page' : undefined}
                    onClick={() => navigate('settings')}
                    className={cn(
                      'relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-4',
                      currentView === 'settings' ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted',
                    )}
                  >
                    <Settings className="h-6 w-6" aria-hidden="true" />
                    {currentView === 'settings' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                    )}
                  </button>
                  {currentUser.role === 'admin' && (
                    <button
                      type="button"
                      aria-label="Top-Up Token"
                      title="Top-Up Token"
                      onClick={() => { setOpenGroup(null); setIsTopUpOpen(true); }}
                      className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-4 hover:bg-muted"
                    >
                      <CircleDollarSign className="h-6 w-6" aria-hidden="true" />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {pradanaTokenBalance.toLocaleString('id-ID', { maximumFractionDigits: 2 })}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Tema ${theme === 'dark' ? 'Terang' : 'Gelap'}`}
                    title={`Tema ${theme === 'dark' ? 'Terang' : 'Gelap'}`}
                    onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                    className="flex min-h-14 flex-col items-center justify-center rounded-xl border px-2 py-4 hover:bg-muted"
                  >
                    {theme === 'dark' ? <Sun className="h-6 w-6" aria-hidden="true" /> : <Moon className="h-6 w-6" aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    aria-label="Keluar"
                    title="Keluar"
                    onClick={async () => { await logout(); router.push('/login'); }}
                    className="flex min-h-14 flex-col items-center justify-center rounded-xl border px-2 py-4 text-destructive hover:bg-muted"
                  >
                    <LogOut className="h-6 w-6" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="Menu utama"
        className="fixed inset-x-3 bottom-3 z-50 rounded-2xl border bg-background/95 shadow-xl backdrop-blur lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex items-stretch justify-around">
          {groups.map((group) => {
            const isActive = activeGroup?.group === group.group || openGroup === group.group;
            return (
              <button
                key={group.group}
                type="button"
                aria-label={group.group}
                title={group.group}
                aria-expanded={openGroup === group.group}
                aria-current={activeGroup?.group === group.group ? 'page' : undefined}
                onClick={() => setOpenGroup(openGroup === group.group ? null : group.group)}
                className={cn(
                  'flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2.5',
                  isActive ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <span className={cn('rounded-full px-3 py-1.5', isActive && 'bg-primary/15')}>
                  <group.icon className="h-6 w-6" aria-hidden="true" />
                </span>
                <span
                  className={cn('h-1.5 w-1.5 rounded-full', isActive ? 'bg-primary' : 'bg-transparent')}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </nav>

      <Dialog open={isTopUpOpen} onOpenChange={setIsTopUpOpen}>
        <TopUpDialog setDialogOpen={setIsTopUpOpen} />
      </Dialog>
    </>
  );
}
