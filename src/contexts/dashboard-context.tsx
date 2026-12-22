
'use client';
import { createContext, useContext, useState, useEffect, useCallback, ReactNode, useRef } from 'react';
import { db } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, onSnapshot, Unsubscribe, where } from 'firebase/firestore';
import type { DocumentData, QuerySnapshot } from 'firebase/firestore';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import type { User, RedemptionOption, Product, Store, Customer, Transaction, PendingOrder, Table, ChallengePeriod, TransactionFeeSettings } from '@/lib/types';

// Default settings, defined on the client-side to avoid server imports.
const defaultFeeSettings: TransactionFeeSettings = {
  tokenValueRp: 1000,
  feePercentage: 0.005,
  minFeeRp: 500,
  maxFeeRp: 2500,
  aiUsageFee: 1,
  newStoreBonusTokens: 50,
  aiBusinessPlanFee: 25,
  aiSessionFee: 5,
  aiSessionDurationMinutes: 30,
  catalogMonthlyFee: 250,
  catalogSixMonthFee: 1400,
  catalogYearlyFee: 2500,
  catalogTrialFee: 55,
  catalogTrialDurationMonths: 1,
  taxPercentage: 0,
  serviceFeePercentage: 0,
};

interface DashboardContextType {
  dashboardData: {
    stores: Store[];
    products: Product[];
    customers: Customer[];
    transactions: Transaction[];
    pendingOrders: PendingOrder[];
    users: User[];
    redemptionOptions: RedemptionOption[];
    tables: Table[];
    challengePeriods: ChallengePeriod[];
    feeSettings: TransactionFeeSettings;
  };
  isLoading: boolean;
  refreshData: () => void;
  playNotificationSound: () => void;
  runTour: boolean;
  setRunTour: React.Dispatch<React.SetStateAction<boolean>>;
  startTour: () => void;
}

const DashboardContext = createContext<DashboardContextType | undefined>(undefined);

// A new function to fetch settings from the API route
async function fetchTransactionFeeSettings(): Promise<TransactionFeeSettings> {
    try {
        const response = await fetch('/api/app-settings');
        if (!response.ok) {
            console.error("Failed to fetch app settings, using defaults.");
            return defaultFeeSettings;
        }
        const data = await response.json();
        // Merge with defaults to ensure all properties are present
        return { ...defaultFeeSettings, ...data };
    } catch (error) {
        console.error("Error fetching app settings:", error);
        return defaultFeeSettings;
    }
}


export function DashboardProvider({ children }: { children: ReactNode }) {
  const { currentUser, activeStore, isLoading: isAuthLoading, refreshPradanaTokenBalance } = useAuth();
  const { toast } = useToast();
  const notificationAudioRef = useRef<HTMLAudioElement>(null);
  const prevTransactionsRef = useRef<Transaction[]>([]);
  const prevTablesRef = useRef<Table[]>([]);


  const [stores, setStores] = useState<Store[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [redemptionOptions, setRedemptionOptions] = useState<RedemptionOption[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [challengePeriods, setChallengePeriods] = useState<ChallengePeriod[]>([]);
  const [feeSettings, setFeeSettings] = useState<TransactionFeeSettings>(defaultFeeSettings);
  const [isLoading, setIsLoading] = useState(true);
  const [runTour, setRunTour] = useState(false);
  
  const playNotificationSound = useCallback(() => {
    notificationAudioRef.current?.play().catch(e => console.error("Audio playback failed:", e));
  }, []);

  const startTour = useCallback(() => {
    // localStorage.removeItem('chika-tour-viewed');
    // setTimeout(() => setRunTour(true), 100);
    toast({ title: "Fitur Tur Dinonaktifkan", description: "Fitur tur panduan sedang dalam perbaikan." });
  }, [toast]);


  const refreshData = useCallback(async () => {
    if (!currentUser) return;
    if (currentUser.role !== 'superadmin' && !activeStore) return;

    setIsLoading(true);
    
    try {
        const storeId = activeStore?.id;
        const isSuperAdmin = currentUser.role === 'superadmin';

        // Data isolation antar-toko: pengguna biasa hanya memuat toko,
        // karyawan, dan pesanan tertunda milik tokonya sendiri.
        // Superadmin (panel platform) tetap memuat semuanya.
        const storesQuery = isSuperAdmin
            ? collection(db, 'stores')
            : currentUser.role === 'admin'
                ? query(collection(db, 'stores'), where('adminUids', 'array-contains', currentUser.id))
                : query(collection(db, 'stores'), where('__name__', '==', storeId));
        const usersQuery = isSuperAdmin || !storeId
            ? collection(db, 'users')
            : query(collection(db, 'users'), where('storeId', '==', storeId));

        const emptySnapshot = { docs: [] } as unknown as QuerySnapshot<DocumentData>;

        const [
            storesSnapshot,
            productsSnapshot,
            customersSnapshot,
            usersSnapshot,
            redemptionOptionsSnapshot,
            feeSettingsData,
            challengePeriodsSnapshot,
        ] = await Promise.all([
            getDocs(storesQuery),
            storeId ? getDocs(query(collection(db, 'stores', storeId, 'products'), orderBy('name'))) : Promise.resolve(emptySnapshot),
            storeId ? getDocs(query(collection(db, 'stores', storeId, 'customers'), orderBy('joinDate', 'desc'))) : Promise.resolve(emptySnapshot),
            getDocs(usersQuery),
            storeId ? getDocs(collection(db, 'stores', storeId, 'redemptionOptions')) : Promise.resolve(emptySnapshot),
            fetchTransactionFeeSettings(),
            storeId ? getDocs(query(collection(db, 'stores', storeId, 'challengePeriods'), orderBy('createdAt', 'desc'))) : Promise.resolve(emptySnapshot),
        ]);

        // Firestore dipakai bersama Chika POS Retail: toko ber-storeType
        // 'retail' disaring keluar agar tidak tercampur di F&B. Toko lama
        // tanpa storeType tetap dimuat (tenant lama jangan terkunci).
        // Superadmin tetap melihat semua untuk panel platform.
        setStores(storesSnapshot.docs
            .map(doc => ({ id: doc.id, ...doc.data() } as Store))
            .filter(store => isSuperAdmin || store.storeType !== 'retail'));
        setProducts(productsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Product)));
        const loadedUsers = usersSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as User));
        if (!loadedUsers.some(u => u.id === currentUser.id)) loadedUsers.push(currentUser);
        setUsers(loadedUsers);
        setCustomers(customersSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Customer)));
        setRedemptionOptions(redemptionOptionsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as RedemptionOption)));
        setChallengePeriods(challengePeriodsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ChallengePeriod)));
        setFeeSettings(feeSettingsData);
        
        if (activeStore) {
            refreshPradanaTokenBalance();
        }

    } catch (error) {
        console.error("Error fetching static dashboard data: ", error);
        toast({
            variant: 'destructive',
            title: 'Gagal Memuat Data Statis',
            description: 'Terjadi kesalahan saat mengambil data dasar. Beberapa fitur mungkin tidak berfungsi.'
        });
    } finally {
        setIsLoading(false);
    }
  }, [currentUser, activeStore, toast, refreshPradanaTokenBalance]);

  useEffect(() => {
    if (isAuthLoading) {
      setIsLoading(true);
      return;
    }
    
    if (!currentUser) {
        setIsLoading(false);
        // Clear all data if user logs out
        setStores([]);
        setProducts([]);
        setCustomers([]);
        setTransactions([]);
        setPendingOrders([]);
        setUsers([]);
        setRedemptionOptions([]);
        setTables([]);
        setChallengePeriods([]);
        setFeeSettings(defaultFeeSettings);
        return;
    }

    if (currentUser && (currentUser.role === 'superadmin' || activeStore)) {
        refreshData();
    } else if (currentUser && currentUser.role !== 'superadmin' && !activeStore) {
        setIsLoading(true);
        return;
    }

    let unsubscribes: Unsubscribe[] = [];

    if (currentUser.role !== 'superadmin' && activeStore?.id) {
        const storeId = activeStore.id;
        
        const transactionsQuery = query(collection(db, 'stores', storeId, 'transactions'), orderBy('createdAt', 'desc'));
        const tablesQuery = query(collection(db, 'stores', storeId, 'tables'), orderBy('name'));
        const pendingOrdersQuery = query(collection(db, 'pendingOrders'), where('storeId', '==', storeId));

        const unsubTransactions = onSnapshot(transactionsQuery, (snapshot) => {
            const newTransactions = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transaction));
            setTransactions(newTransactions);
        }, (error) => console.error("Error listening to transactions: ", error));

        const unsubTables = onSnapshot(tablesQuery, (snapshot) => {
            const newTables = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Table));
            setTables(newTables);
        }, (error) => console.error("Error listening to tables: ", error));
        
        const unsubPendingOrders = onSnapshot(pendingOrdersQuery, (snapshot) => {
            setPendingOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as PendingOrder)));
        }, (error) => console.error("Error listening to pending orders: ", error));

        unsubscribes = [unsubTransactions, unsubTables, unsubPendingOrders];
    }

    return () => {
        unsubscribes.forEach(unsub => unsub());
    };
  }, [isAuthLoading, currentUser, activeStore, refreshData]);

  // Effect for handling notifications based on state changes
  useEffect(() => {
    const prevTxCount = prevTransactionsRef.current.length;
    const currentTxCount = transactions.length;

    if (prevTxCount > 0 && currentTxCount > prevTxCount) {
        const newTransaction = transactions[0]; // Assuming newest is at the start
        if (newTransaction.status === 'Diproses') {
             playNotificationSound();
             toast({
                title: "🔔 Pesanan Baru untuk Dapur!",
                description: `Ada pesanan baru yang perlu disiapkan.`,
            });
        }
    }
    
    // Check for new virtual tables from catalog orders
    const prevTableCount = prevTablesRef.current.length;
    const currentTableCount = tables.length;
    if (prevTableCount > 0 && currentTableCount > prevTableCount) {
        const prevTableIds = new Set(prevTablesRef.current.map(t => t.id));
        const newTables = tables.filter(t => !prevTableIds.has(t.id));
        
        const newVirtualOrder = newTables.find(t => t.isVirtual && t.status === 'Terisi');

        if (newVirtualOrder) {
            playNotificationSound();
            toast({
                title: "🔔 Pesanan Online Baru Masuk!",
                description: `Pesanan baru dari ${newVirtualOrder.name} telah masuk.`,
            });
        }
    }

    // Update refs for the next render
    prevTransactionsRef.current = transactions;
    prevTablesRef.current = tables;

  }, [transactions, tables, playNotificationSound, toast]);


  const value = {
    dashboardData: {
        stores,
        products,
        customers,
        transactions,
        pendingOrders,
        users,
        redemptionOptions,
        tables,
        challengePeriods,
        feeSettings,
    },
    isLoading,
    refreshData,
    playNotificationSound,
    runTour,
    setRunTour,
    startTour,
  };

  return (
    <DashboardContext.Provider value={value}>
        {children}
        <audio ref={notificationAudioRef} src="https://cdn.freesound.org/previews/242/242857_4284968-lq.mp3" preload="auto" />
    </DashboardContext.Provider>
  );
}

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (context === undefined) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  return context;
}
