

'use client';

import * as React from 'react';
import type { Store, Product, ProductCategory, RedemptionOption, Customer, OrderPayload, CartItem, TableOrder, ProductInfo } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import Image from 'next/image';
import { ChefHat, PackageX, MessageCircle, Sparkles, Send, Loader, Gift, ShoppingCart, PlusCircle, MinusCircle, XCircle, LogIn, UserCircle, LogOut, Crown, Coins, Receipt, Percent, HandCoins, MessageSquare, QrCode as QrCodeIcon, Wallet, Search, CheckCircle, LayoutGrid, Rows3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter, SheetTrigger, SheetClose } from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import ReactMarkdown from 'react-markdown';
import { CatalogAssistantInput, CatalogAssistantOutput } from '@/lib/types';
import { useParams } from 'next/navigation';
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel"
import Autoplay from "embla-carousel-autoplay"
import { cn } from '@/lib/utils';
import { CustomerAuthDialog } from '@/components/catalog/customer-auth-dialog';
import { useToast } from '@/hooks/use-toast';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { QrisPaymentCode } from '@/components/qris-payment-code';
import { Badge } from '@/components/ui/badge';
import { catalogQrisStatusLabel, type CatalogQrisInfo } from '@/lib/catalog-qris-core';

function groupProducts(products: Product[]): Record<string, Product[]> {
    return products.reduce((acc, product) => {
        const category = product.category || 'Lainnya';
        if (!acc[category]) {
            acc[category] = [];
        }
        acc[category].push(product);
        return acc;
    }, {} as Record<ProductCategory, Product[]>);
}


type ChatMessage = {
  sender: 'user' | 'ai';
  text: string;
};

function CatalogAIChat({ store, productContext, open, onOpenChange, initialQuestion }: { store: Store, productContext: ProductInfo, open: boolean, onOpenChange: (open: boolean) => void, initialQuestion: string | null }) {
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(false);
  const scrollAreaRef = React.useRef<HTMLDivElement>(null);
  
  const sendMessage = React.useCallback(async (question: string) => {
    setIsLoading(true);
    setInput('');
    
    // Add user message immediately if it's not the initial, automated question
    if (question !== initialQuestion) {
       setMessages(prev => [...prev, { sender: 'user', text: question }]);
    }

    try {
        const payload: CatalogAssistantInput = {
            userQuestion: question,
            productContext: productContext,
            storeName: store.name,
        };

        const response = await fetch('/api/catalog-assistant', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Gagal mendapatkan jawaban dari AI.');
        }

        const result: CatalogAssistantOutput = await response.json();
        setMessages(prev => [...prev, { sender: 'ai', text: result.answer }]);

    } catch (error) {
        setMessages(prev => [...prev, { sender: 'ai', text: `Maaf, terjadi kesalahan: ${(error as Error).message}` }]);
    } finally {
        setIsLoading(false);
    }
  }, [initialQuestion, productContext, store.name]);

  React.useEffect(() => {
    if (open) {
      const introMessage = { sender: 'ai' as const, text: `Halo! Saya asisten AI dari ${store.name}. Ada yang bisa saya bantu terkait produk ${productContext.name}?` };
      setMessages([introMessage]);
      if (initialQuestion) {
        sendMessage(initialQuestion);
      }
    }
  }, [open, initialQuestion, store.name, productContext.name, sendMessage]);
  
  React.useEffect(() => {
    if (scrollAreaRef.current) {
        setTimeout(() => {
            const viewport = scrollAreaRef.current?.querySelector('div[data-radix-scroll-area-viewport]');
            if (viewport) viewport.scrollTop = viewport.scrollHeight;
        }, 100);
    }
}, [messages]);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;
    sendMessage(input);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md flex flex-col h-screen sm:h-[80vh]">
        <DialogHeader>
          <DialogTitle className="font-headline tracking-wider flex items-center gap-2">
            <Sparkles className="text-primary"/> Asisten AI - {store.name}
          </DialogTitle>
        </DialogHeader>
        <ScrollArea className="flex-grow pr-4 -mr-4" ref={scrollAreaRef}>
            <div className="space-y-4">
                {messages.map((message, index) => (
                    <div key={index} className={`flex items-start gap-2 ${message.sender === 'user' ? 'justify-end' : ''}`}>
                         {message.sender === 'ai' && (
                            <Avatar className='h-8 w-8'>
                                <AvatarFallback className='bg-primary text-primary-foreground'><Sparkles className='h-5 w-5'/></AvatarFallback>
                            </Avatar>
                        )}
                        <div className={`rounded-lg p-3 max-w-[80%] ${message.sender === 'ai' ? 'bg-secondary' : 'bg-primary text-primary-foreground'}`}>
                             <ReactMarkdown className="prose prose-sm dark:prose-invert max-w-none">{message.text}</ReactMarkdown>
                        </div>
                    </div>
                ))}
                {isLoading && (
                    <div className="flex items-start gap-2">
                        <Avatar className='h-8 w-8'>
                            <AvatarFallback className='bg-primary text-primary-foreground'><Sparkles className='h-5 w-5'/></AvatarFallback>
                        </Avatar>
                         <div className="rounded-lg p-3 bg-secondary">
                            <Loader className="h-5 w-5 animate-spin" />
                        </div>
                    </div>
                )}
            </div>
        </ScrollArea>
        <DialogFooter>
            <form onSubmit={handleFormSubmit} className="flex w-full items-center space-x-2">
                <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Tanya tentang produk ini..." disabled={isLoading} />
                <Button type="submit" size="icon" disabled={isLoading || !input.trim()}>
                    <Send className="h-4 w-4" />
                </Button>
            </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PromotionSection({ promotions }: { promotions: RedemptionOption[] }) {
    if (promotions.length === 0) return null;

    if (promotions.length === 1) {
        const promo = promotions[0];
        return (
            <section className="mb-8">
                 <Card className="bg-primary/10 border-primary/30">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-primary"><Gift /> Promo Spesial!</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <p className="text-lg font-semibold">{promo.description}</p>
                        <p className="text-muted-foreground">Tukarkan dengan {promo.pointsRequired.toLocaleString('id-ID')} Poin</p>
                    </CardContent>
                </Card>
            </section>
        )
    }

    return (
        <section className="mb-8">
            <Carousel
                plugins={[
                    Autoplay({
                        delay: 5000,
                    }),
                ]}
                className="w-full"
            >
                <CarouselContent>
                    {promotions.map((promo) => (
                        <CarouselItem key={promo.id}>
                            <Card className="bg-primary/10 border-primary/30">
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2 text-primary"><Gift /> Promo Spesial!</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <p className="text-lg font-semibold">{promo.description}</p>
                                    <p className="text-muted-foreground">Tukarkan dengan {promo.pointsRequired.toLocaleString('id-ID')} Poin</p>
                                </CardContent>
                            </Card>
                        </CarouselItem>
                    ))}
                </CarouselContent>
                <CarouselPrevious className="left-2" />
                <CarouselNext className="right-2" />
            </Carousel>
        </section>
    );
}

function OrderStatusCard({ order, onComplete, onShowQris }: { order: TableOrder, onComplete: () => void, onShowQris?: () => void }) {
    return (
        <Card className="mb-8 bg-amber-500/10 border-amber-500/30">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-amber-700">
                    <Loader className="animate-spin"/> Pesanan Anda Sedang Diproses
                </CardTitle>
                <CardDescription>Pesanan Anda telah diterima oleh dapur. Mohon tunggu panggilan dari kasir untuk pengambilan.</CardDescription>
            </CardHeader>
            <CardContent>
                <div className="space-y-2">
                    <h4 className="font-semibold">Rincian Pesanan:</h4>
                     {order.items.map(item => (
                        <div key={item.productId} className="flex justify-between items-start text-sm">
                            <div>
                                <p>{item.quantity}x {item.productName}</p>
                                {item.notes && <p className="text-xs italic text-gray-600 pl-2"> &#x21B3; {item.notes}</p>}
                            </div>
                            <p className="font-mono">Rp {(item.quantity * item.price).toLocaleString('id-ID')}</p>
                        </div>
                    ))}
                    <Separator className="my-2"/>
                    <div className="flex justify-between font-bold">
                        <span>Total</span>
                        <span>Rp {order.totalAmount.toLocaleString('id-ID')}</span>
                    </div>
                    {order.catalogQris && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Badge variant="outline" className={order.catalogQris.status === 'paid' ? 'border-emerald-500/40 text-emerald-700' : ''}>
                                {catalogQrisStatusLabel(order.catalogQris)}
                            </Badge>
                            {order.catalogQris.status !== 'paid' && onShowQris && (
                                <Button variant="outline" size="sm" onClick={onShowQris}>
                                    <QrCodeIcon className="mr-1.5 h-4 w-4" /> Tampilkan QRIS
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </CardContent>
            <CardFooter>
                <Button variant="ghost" className="text-muted-foreground" onClick={onComplete}>
                    Pesanan Sudah Diterima? Hapus Status
                </Button>
            </CardFooter>
        </Card>
    )
}

function NoteDialog({ open, onOpenChange, note, onSave }: { open: boolean, onOpenChange: (open: boolean) => void, note: string, onSave: (newNote: string) => void }) {
    const [currentNote, setCurrentNote] = React.useState(note);

    React.useEffect(() => {
        if(open) {
            setCurrentNote(note);
        }
    }, [open, note]);

    const handleSave = () => {
        onSave(currentNote);
        onOpenChange(false);
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Tambah Catatan</DialogTitle>
                </DialogHeader>
                <Textarea 
                    value={currentNote}
                    onChange={(e) => setCurrentNote(e.target.value)}
                    placeholder="Contoh: ekstra pedas, tanpa gula, dll."
                    rows={4}
                />
                <DialogFooter>
                    <Button onClick={handleSave}>Simpan Catatan</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function ProductDetailDialog({ product, open, onOpenChange, onAddToCart }: { product: Product | null, open: boolean, onOpenChange: (open: boolean) => void, onAddToCart: (product: Product) => void }) {
    if (!product) return null;
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md p-0">
                <DialogHeader className="sr-only">
                    <DialogTitle>{product.name}</DialogTitle>
                    <DialogDescription>{product.description || `Detail untuk ${product.name}`}</DialogDescription>
                </DialogHeader>
                <Card className="border-none shadow-none">
                    <div className="relative aspect-square">
                        <Image src={product.imageUrl} alt={product.name} fill className="object-cover rounded-t-lg" unoptimized/>
                    </div>
                    <CardHeader>
                        <CardTitle className="text-2xl font-bold">{product.name}</CardTitle>
                        <CardDescription className="text-primary font-bold text-lg">
                            Rp {product.price.toLocaleString('id-ID')}
                        </CardDescription>
                    </CardHeader>
                    {product.description && (
                        <CardContent>
                            <p className="text-muted-foreground">{product.description}</p>
                        </CardContent>
                    )}
                    <CardFooter>
                        <Button className="w-full" onClick={() => { onAddToCart(product); onOpenChange(false); }}>
                            <PlusCircle className="mr-2 h-4 w-4"/> Tambah ke Keranjang
                        </Button>
                    </CardFooter>
                </Card>
            </DialogContent>
        </Dialog>
    )
}

function QrisDialog({ open, onOpenChange, qrisPayload, qrisImageUrl, storeName, amount, catalogQris }: { open: boolean, onOpenChange: (open: boolean) => void, qrisPayload?: string | null, qrisImageUrl?: string | null, storeName: string, amount: number, catalogQris?: CatalogQrisInfo | null }) {
    const isMiraHub = catalogQris?.source === 'mirahub';
    const isPaid = catalogQris?.status === 'paid';
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-xs">
                <DialogHeader>
                    <DialogTitle className="text-center font-headline tracking-wider">Bayar dengan QRIS</DialogTitle>
                    <DialogDescription className="text-center">
                        {isPaid
                          ? 'Pembayaran sudah terdeteksi lunas.'
                          : isMiraHub
                            ? `Scan QR di bawah ini, bayar persis totalnya. Pembayaran terdeteksi otomatis.`
                            : `Scan QR Code di bawah ini untuk membayar pesanan Anda di ${storeName}, lalu tunjukkan bukti ke kasir.`}
                    </DialogDescription>
                </DialogHeader>
                <div className="flex flex-col items-center justify-center gap-4 p-4">
                    {isPaid ? (
                        <div className="flex flex-col items-center gap-2 text-center">
                            <CheckCircle className="h-14 w-14 text-emerald-600" />
                            <p className="font-semibold text-emerald-700">{catalogQrisStatusLabel(catalogQris)}</p>
                            <p className="text-sm text-muted-foreground">Pesanan Anda sedang diproses dapur.</p>
                        </div>
                    ) : (
                        <>
                        <QrisPaymentCode
                            qrisPayload={isMiraHub ? undefined : qrisPayload}
                            qrisImageUrl={isMiraHub ? undefined : qrisImageUrl}
                            exactPayload={isMiraHub ? catalogQris.qrisPayload : undefined}
                            amount={isMiraHub ? catalogQris.amountPayable : amount}
                            storeName={storeName}
                            displayMerchantName={isMiraHub ? catalogQris.merchantName : undefined}
                            footerNote={isMiraHub && catalogQris.uniqueCode > 0
                              ? `Sudah termasuk kode unik ${catalogQris.uniqueCode} agar pembayaran terdeteksi otomatis.`
                              : undefined}
                        />
                        <Alert>
                            <QrCodeIcon className="h-4 w-4" />
                            <AlertTitle>{isMiraHub ? 'Menunggu pembayaran…' : 'Penting!'}</AlertTitle>
                            <AlertDescription>
                                {isMiraHub
                                  ? 'Status di halaman ini berubah otomatis menjadi lunas sesudah pembayaran terdeteksi.'
                                  : 'QRIS manual: setelah membayar, tunjukkan bukti ke kasir agar pesanan diproses.'}
                            </AlertDescription>
                        </Alert>
                        </>
                    )}
                </div>
                <DialogFooter>
                    <Button onClick={() => onOpenChange(false)} className="w-full">Tutup</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export default function CatalogPage() {
    const params = useParams();
    const slug = params.slug as string;
    const { toast } = useToast();

    const [data, setData] = React.useState<{
        store: Store | null;
        products: Product[];
        promotions: RedemptionOption[];
        error?: string;
    } | null>(null);
    const [isLoading, setIsLoading] = React.useState(true);

    const [isChatOpen, setIsChatOpen] = React.useState(false);
    const [initialChatQuestion, setInitialChatQuestion] = React.useState<string | null>(null);
    const [currentProductContext, setCurrentProductContext] = React.useState<ProductInfo | null>(null);
    const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null);
    const [cart, setCart] = React.useState<CartItem[]>([]);
    const [isSubmittingOrder, setIsSubmittingOrder] = React.useState(false);
    const [noteProduct, setNoteProduct] = React.useState<CartItem | null>(null);
    const [isAuthDialogOpen, setIsAuthDialogOpen] = React.useState(false);
    const [loggedInCustomer, setLoggedInCustomer] = React.useState<Customer | null>(null);
    const [activeOrder, setActiveOrder] = React.useState<(TableOrder & { tableId?: string; statusToken?: string }) | null>(null);
    const [searchQuery, setSearchQuery] = React.useState('');
    const [gridCols, setGridCols] = React.useState<'1' | '2'>('2');
    const changeGridCols = (cols: '1' | '2') => { setGridCols(cols); try { localStorage.setItem('paguyuban-katalog-grid', cols); } catch { /* abaikan */ } };
    const [selectedProductForDetail, setSelectedProductForDetail] = React.useState<Product | null>(null);
    const [isQrisDialogOpen, setIsQrisDialogOpen] = React.useState(false);
    const [paymentMethod, setPaymentMethod] = React.useState<'CASHIER' | 'QRIS'>('CASHIER');

    const sessionKey = `chika-customer-session-${slug}`;
    const activeOrderKey = `chika-active-order-${slug}`;

    React.useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            try {
                const response = await fetch(`/api/catalog-data?slug=${slug}`);
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.error || 'Gagal memuat data katalog.');
                }
                setData(result);
            } catch (err) {
                setData({ store: null, products: [], promotions: [], error: (err as Error).message });
            } finally {
                setIsLoading(false);
            }
        };

        if (slug) {
            fetchData();
        }

        try { const savedGrid = localStorage.getItem('paguyuban-katalog-grid'); if (savedGrid === '1' || savedGrid === '2') setGridCols(savedGrid); } catch { /* abaikan */ }
        const savedSession = localStorage.getItem(sessionKey);
        if (savedSession) {
            try {
                setLoggedInCustomer(JSON.parse(savedSession));
            } catch {
                localStorage.removeItem(sessionKey);
            }
        }
        const savedOrder = localStorage.getItem(activeOrderKey);
        if (savedOrder) {
            try {
                setActiveOrder(JSON.parse(savedOrder));
            } catch {
                localStorage.removeItem(activeOrderKey);
            }
        }
    }, [slug, sessionKey, activeOrderKey]);

    const { store, products, promotions, error } = data || { store: null, products: [], promotions: [], error: undefined };
    
    const {
        cartSubtotal,
        taxAmount,
        serviceFeeAmount,
        totalAmount
    } = React.useMemo(() => {
        const subtotal = cart.reduce((total, item) => total + item.price * item.quantity, 0);
        const taxRate = store?.financialSettings?.taxPercentage ?? 0;
        const serviceRate = store?.financialSettings?.serviceFeePercentage ?? 0;
        
        const tax = subtotal * (taxRate / 100);
        const service = subtotal * (serviceRate / 100);
        const total = subtotal + tax + service;

        return {
            cartSubtotal: subtotal,
            taxAmount: tax,
            serviceFeeAmount: service,
            totalAmount: total
        };
    }, [cart, store]);

    const cartItemCount = cart.reduce((total, item) => total + item.quantity, 0);

    const handleLoginSuccess = (customer: Customer) => {
        setLoggedInCustomer(customer);
        localStorage.setItem(sessionKey, JSON.stringify(customer));
        setIsAuthDialogOpen(false);
        toast({
            title: `Selamat Datang, ${customer.name}!`,
            description: "Anda berhasil masuk. Sekarang Anda bisa memesan langsung.",
        });
    };
    
    const handleLogout = () => {
        setLoggedInCustomer(null);
        localStorage.removeItem(sessionKey);
        toast({
            title: "Anda telah keluar.",
        });
    };


    const addToCart = (product: Product) => {
        setCart(currentCart => {
            const existingItem = currentCart.find(item => item.productId === product.id);
            if (existingItem) {
                return currentCart.map(item =>
                    item.productId === product.id ? { ...item, quantity: item.quantity + 1 } : item
                );
            }
            return [...currentCart, { productId: product.id, productName: product.name, price: product.price, quantity: 1, notes: '' }];
        });
    };

    const updateQuantity = (productId: string, newQuantity: number) => {
        if (newQuantity <= 0) {
            setCart(currentCart => currentCart.filter(item => item.productId !== productId));
        } else {
            setCart(currentCart =>
                currentCart.map(item =>
                    item.productId === productId ? { ...item, quantity: newQuantity } : item
                )
            );
        }
    };
    
     const handleNoteSave = (productId: string, newNote: string) => {
        setCart(currentCart =>
            currentCart.map(item =>
                item.productId === productId ? { ...item, notes: newNote } : item
            )
        );
    };

    const handleAskAI = (e: React.MouseEvent, product: Product) => {
        e.stopPropagation();
        setCurrentProductContext({
            name: product.name,
            description: product.description,
            price: product.price,
        });
        setInitialChatQuestion(`Jelaskan tentang ${product.name}`);
        setIsChatOpen(true);
    };

    // Polling status pembayaran pembeli (token pesanan): sekaligus
    // deteksi otomatis QRIS MiraHub di server.
    React.useEffect(() => {
        if (!activeOrder?.tableId || !activeOrder?.statusToken || !store?.id) return;
        if (activeOrder.catalogQris?.status === 'paid') return;
        let cancelled = false;
        const fetchStatus = async () => {
            try {
                const response = await fetch('/api/catalog/order-status', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ storeId: store.id, tableId: activeOrder.tableId, token: activeOrder.statusToken }),
                });
                if (!response.ok || cancelled) return;
                const data = await response.json();
                setActiveOrder(prev => {
                    if (!prev || prev.tableId !== data.tableId) return prev;
                    const next = {
                        ...prev,
                        totalAmount: data.totalAmount ?? prev.totalAmount,
                        paidAt: data.paidAt ?? prev.paidAt,
                        catalogQris: data.catalogQris ?? prev.catalogQris,
                    };
                    localStorage.setItem(activeOrderKey, JSON.stringify(next));
                    return next;
                });
            } catch {
                // pertahankan status terakhir
            }
        };
        fetchStatus();
        const interval = setInterval(fetchStatus, 10000);
        return () => { cancelled = true; clearInterval(interval); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeOrder?.tableId, activeOrder?.statusToken, activeOrder?.catalogQris?.status, store?.id, activeOrderKey]);

    const handleCreateOrder = async () => {
        if (!loggedInCustomer || !store || cart.length === 0) return;
        setIsSubmittingOrder(true);
        try {
            const payload: OrderPayload = {
                storeId: store.id,
                customer: loggedInCustomer,
                cart: cart.map(item => ({
                    productId: item.productId,
                    productName: item.productName,
                    price: item.price,
                    quantity: item.quantity,
                    notes: item.notes,
                })),
                subtotal: cartSubtotal,
                taxAmount: taxAmount,
                serviceFeeAmount: serviceFeeAmount,
                totalAmount: totalAmount,
                paymentMethod: paymentMethod,
            };
            const response = await fetch('/api/catalog/order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Gagal membuat pesanan.');
            }
            const result = await response.json();
            
            if (result.success && result.table?.currentOrder) {
                const newOrder = {
                    ...(result.table.currentOrder as TableOrder),
                    tableId: result.table.id,
                    statusToken: result.statusToken,
                    catalogQris: result.catalogQris ?? result.table.currentOrder.catalogQris,
                };
                setActiveOrder(newOrder);
                localStorage.setItem(activeOrderKey, JSON.stringify(newOrder));
                if (paymentMethod === 'QRIS') setIsQrisDialogOpen(true);
            }
            
            toast({
                title: 'Pesanan Berhasil Dibuat!',
                description: 'Pesanan Anda sedang diproses oleh dapur. Silakan tunggu notifikasi selanjutnya.',
            });
            setCart([]);
        } catch (error) {
            toast({
                variant: 'destructive',
                title: 'Gagal Membuat Pesanan',
                description: (error as Error).message,
            });
        } finally {
            setIsSubmittingOrder(false);
        }
    };

    const handleCompleteOrder = () => {
        setActiveOrder(null);
        localStorage.removeItem(activeOrderKey);
        toast({
            title: "Status Dihapus",
            description: "Terima kasih atas kunjungan Anda!",
        });
    }

    const categories = React.useMemo(() => {
        if (!products) return [];
        const uniqueCategories = new Set(products.map(p => p.category));
        return ['Semua', ...Array.from(uniqueCategories)];
    }, [products]);
    
    const filteredProducts = React.useMemo(() => {
        if (!products) return {};
        const q = searchQuery.trim().toLowerCase();
        const visibleProducts = products.filter(p => {
            if (selectedCategory && selectedCategory !== 'Semua' && p.category !== selectedCategory) return false;
            if (!q) return true;
            return (
                p.name.toLowerCase().includes(q) ||
                (p.description ?? '').toLowerCase().includes(q) ||
                p.category.toLowerCase().includes(q)
            );
        });
        return groupProducts(visibleProducts);
    }, [products, selectedCategory, searchQuery]);

    if (isLoading) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loader className="h-8 w-8 animate-spin text-primary" />
        </div>
      );
    }
    
    if (error || !store) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-secondary p-4">
                <Alert variant="destructive" className="w-auto max-w-md">
                    <ChefHat className="h-4 w-4" />
                    <AlertTitle>Katalog Tidak Tersedia</AlertTitle>
                    <AlertDescription>{error || "Katalog yang Anda cari tidak dapat ditemukan."}</AlertDescription>
                </Alert>
            </div>
        );
    }

    return (
        <>
        <Sheet>
        <div className="min-h-screen bg-background">
            <header className="border-b px-4 py-4">
                <div className="container mx-auto w-full min-w-0 max-w-4xl">
                    <h1 className="break-words text-center text-2xl font-headline font-bold tracking-wider sm:text-3xl">{store.name}</h1>
                    {store.location && <p className="mt-1 text-center text-sm text-muted-foreground">{store.location}</p>}
                    <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            {loggedInCustomer && (
                                <Button variant="ghost" size="sm" className="px-2 text-muted-foreground" onClick={handleLogout}>
                                    <LogOut className="mr-1.5 h-4 w-4 shrink-0" /> Keluar
                                </Button>
                            )}
                        </div>
                        <div className="min-w-0 shrink-0">
                            {loggedInCustomer ? (
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <div className='flex cursor-pointer items-center justify-end gap-1.5 text-sm font-semibold' role="button">
                                            <UserCircle className="h-5 w-5 shrink-0" />
                                            <span className='max-w-24 truncate'>{loggedInCustomer.name.split(' ')[0]}</span>
                                        </div>
                                    </PopoverTrigger>
                                    <PopoverContent className="mr-4 w-auto space-y-2 p-4">
                                        <h4 className="font-medium leading-none">{loggedInCustomer.name}</h4>
                                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                            <Coins className="h-4 w-4 text-primary" /> Poin Anda: <span className="font-bold text-primary">{loggedInCustomer.loyaltyPoints}</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                            <Crown className="h-4 w-4 text-amber-500" /> Tier: <span className="font-bold text-foreground">{loggedInCustomer.memberTier}</span>
                                        </div>
                                    </PopoverContent>
                                </Popover>
                            ) : (
                                <Button variant="outline" size="sm" onClick={() => setIsAuthDialogOpen(true)}>
                                    <LogIn className="mr-2 h-4 w-4" /> Login
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            </header>
            
            <main className="container mx-auto w-full min-w-0 max-w-4xl overflow-x-clip p-4 pb-28 md:p-8 md:pb-28">
                 {activeOrder ? (
                    <OrderStatusCard order={activeOrder} onComplete={handleCompleteOrder} onShowQris={() => setIsQrisDialogOpen(true)} />
                 ) : (
                    promotions && <PromotionSection promotions={promotions} />
                 )}
                 
                {products && products.length > 0 && (
                    <div className="sticky top-0 z-10 -mx-4 mb-6 space-y-3 bg-background/95 px-4 py-3 backdrop-blur-sm md:-mx-8 md:px-8">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Cari menu… mis. nasi goreng, es teh"
                                className="w-full pl-9"
                                aria-label="Cari menu"
                            />
                        </div>
                        <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                                <div className="flex gap-2 pb-1">
                                    {categories.map(category => (
                                        <Button
                                            key={category}
                                            size="sm"
                                            variant={(selectedCategory === category || (selectedCategory === null && category === 'Semua')) ? 'default' : 'outline'}
                                            onClick={() => setSelectedCategory(category === 'Semua' ? null : category)}
                                            className="shrink-0 rounded-full"
                                        >
                                            {category}
                                        </Button>
                                    ))}
                                </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5 rounded-full border p-0.5" role="group" aria-label="Pilihan tampilan grid">
                                <Button type="button" size="sm" variant={gridCols === '1' ? 'default' : 'ghost'} className="h-8 rounded-full px-2.5" aria-pressed={gridCols === '1'} title="Tampilan 1 kolom" onClick={() => changeGridCols('1')}>
                                    <Rows3 className="h-4 w-4" /><span className="sr-only">1 kolom</span>
                                </Button>
                                <Button type="button" size="sm" variant={gridCols === '2' ? 'default' : 'ghost'} className="h-8 rounded-full px-2.5" aria-pressed={gridCols === '2'} title="Tampilan 2 kolom" onClick={() => changeGridCols('2')}>
                                    <LayoutGrid className="h-4 w-4" /><span className="sr-only">2 kolom</span>
                                </Button>
                            </div>
                        </div>
                    </div>
                )}

                 {products && products.length > 0 ? (
                    Object.keys(filteredProducts).length > 0 ? (
                    <div className="space-y-10">
                        {Object.entries(filteredProducts).map(([category, productsInCategory]) => (
                            <section key={category} id={category.replace(/\s+/g, '-')}>
                                <h2 className="text-xl font-bold font-headline mb-4 border-b-2 border-primary pb-2 sm:text-2xl">{category}</h2>
                                <div className={gridCols === '2' ? 'grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3' : 'mx-auto grid w-full max-w-xl grid-cols-1 gap-4'}>
                                    {productsInCategory.map(product => {
                                        const itemInCart = cart.find(item => item.productId === product.id);
                                        return (
                                        <Card key={product.id} className="group flex min-w-0 cursor-pointer flex-col overflow-hidden" onClick={() => setSelectedProductForDetail(product)}>
                                            <div className={gridCols === '2' ? 'relative aspect-[4/3]' : 'relative aspect-[16/10]'}>
                                                <Image src={product.imageUrl} alt={product.name} fill className="object-cover transition-transform group-hover:scale-105" unoptimized/>
                                                {product.stock === 0 && (
                                                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                                      <div className="text-center text-white">
                                                        <PackageX className="mx-auto h-8 w-8" />
                                                        <p className="font-bold">Stok Habis</p>
                                                      </div>
                                                    </div>
                                                )}
                                            </div>
                                            <CardHeader className="flex-grow space-y-1 p-3 pb-0 sm:p-6 sm:pb-0">
                                                <p className="mb-1 inline-flex max-w-full truncate rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-secondary-foreground sm:text-xs">{product.category}</p>
                                                <CardTitle className="line-clamp-2 text-sm leading-snug sm:text-lg">{product.name}</CardTitle>
                                                <CardDescription className="text-sm font-bold text-primary sm:text-base">
                                                    Rp {product.price.toLocaleString('id-ID')}
                                                </CardDescription>
                                            </CardHeader>
                                            {product.description && (
                                                <CardContent className="flex-grow p-3 pb-0 sm:p-6 sm:pb-0">
                                                    <p className="line-clamp-2 text-xs text-muted-foreground sm:text-sm">{product.description}</p>
                                                </CardContent>
                                            )}
                                             <CardFooter className="mt-auto flex-col items-stretch gap-2 p-3 pt-3 sm:p-6 sm:pt-4">
                                                {itemInCart?.notes && (
                                                    <Button variant="outline" size="sm" className="w-full max-w-full truncate text-xs text-muted-foreground" onClick={(e) => { e.stopPropagation(); setNoteProduct(itemInCart); }}>
                                                        Catatan: {itemInCart.notes}
                                                    </Button>
                                                )}
                                                <Button variant="secondary" size="sm" className="h-8 w-full px-2 text-xs" onClick={(e) => handleAskAI(e, product)}>
                                                    <Sparkles className="mr-1 h-3.5 w-3.5 shrink-0" /> Tanya Chika AI
                                                </Button>
                                                {product.stock > 0 ? (
                                                    itemInCart ? (
                                                        <div className="flex w-full min-w-0 items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                                            <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={() => updateQuantity(product.id, itemInCart.quantity - 1)}><MinusCircle className="h-4 w-4" /></Button>
                                                            <span className="min-w-0 flex-grow text-center font-bold">{itemInCart.quantity}</span>
                                                            <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={() => updateQuantity(product.id, itemInCart.quantity + 1)}><PlusCircle className="h-4 w-4" /></Button>
                                                            <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={() => setNoteProduct(itemInCart)}><MessageSquare className="h-4 w-4" /></Button>
                                                        </div>
                                                    ) : (
                                                        <Button variant="outline" size="sm" className="h-9 w-full" onClick={(e) => { e.stopPropagation(); addToCart(product); }} disabled={!!activeOrder}>Tambah</Button>
                                                    )
                                                ) : (
                                                    <Button variant="outline" size="sm" className="h-9 w-full" disabled>Stok Habis</Button>
                                                )}
                                            </CardFooter>
                                        </Card>
                                    )})}
                                </div>
                            </section>
                        ))}
                    </div>
                    ) : (
                    <div className="py-10 text-center text-muted-foreground">
                        <p className="font-semibold">Menu tidak ditemukan</p>
                        <p className="text-sm">Coba kata kunci lain, atau tampilkan semua menu.</p>
                        <Button variant="outline" className="mt-4" onClick={() => { setSearchQuery(''); setSelectedCategory(null); }}>Tampilkan Semua Menu</Button>
                    </div>
                    )
                 ) : (
                    <p className="text-center text-muted-foreground py-10">Belum ada produk untuk ditampilkan di katalog ini.</p>
                 )}
            </main>
        </div>

        {cartItemCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-20">
            <SheetTrigger asChild>
                <Button size="lg" className="rounded-full shadow-lg h-16 w-auto pl-4 pr-6">
                    <ShoppingCart className="h-7 w-7 mr-3"/>
                    <div className="text-left">
                        <p className="font-bold">{cartItemCount} Item</p>
                        <p className="text-xs">Rp {cartSubtotal.toLocaleString('id-ID')}</p>
                    </div>
                </Button>
            </SheetTrigger>
          </div>
        )}
        
        <SheetContent className="flex h-dvh w-full max-w-full flex-col overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="font-headline tracking-wider text-2xl">Pesanan Anda</SheetTitle>
          </SheetHeader>
            {cart.length > 0 ? (
                <>
                <ScrollArea className="my-4 max-h-[40dvh] shrink-0 pr-4 -mr-6">
                    <div className="space-y-4">
                        {cart.map(item => (
                            <div key={item.productId} className="flex items-start gap-4">
                                <div className="flex-1">
                                    <p className="font-semibold">{item.productName}</p>
                                    {item.notes && (
                                        <p className="text-xs text-muted-foreground italic pl-2 border-l-2 ml-2 my-1">
                                            &quot;{item.notes}&quot;
                                        </p>
                                    )}
                                    <p className="text-sm text-muted-foreground">Rp {item.price.toLocaleString('id-ID')}</p>
                                </div>
                                 <div className="flex items-center gap-2">
                                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => updateQuantity(item.productId, item.quantity - 1)}><MinusCircle className="h-4 w-4" /></Button>
                                    <span className="font-bold text-center w-4">{item.quantity}</span>
                                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => updateQuantity(item.productId, item.quantity + 1)}><PlusCircle className="h-4 w-4" /></Button>
                                </div>
                                <p className="font-mono text-sm w-20 text-right">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</p>
                                 <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => setNoteProduct(item)}><MessageSquare className="h-5 w-5" /></Button>
                            </div>
                        ))}
                    </div>
                </ScrollArea>
                <SheetFooter className="flex-col space-y-4 pt-4 border-t">
                    <div className="space-y-1 text-sm">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">Subtotal</span>
                            <span>Rp {cartSubtotal.toLocaleString('id-ID')}</span>
                        </div>
                         {taxAmount > 0 && store?.financialSettings?.taxPercentage && (
                            <div className="flex justify-between">
                                <span className="text-muted-foreground flex items-center gap-1"><Percent className="h-3 w-3"/> Pajak ({store.financialSettings.taxPercentage}%)</span>
                                <span>Rp {taxAmount.toLocaleString('id-ID')}</span>
                            </div>
                        )}
                        {serviceFeeAmount > 0 && store?.financialSettings?.serviceFeePercentage && (
                            <div className="flex justify-between">
                                <span className="text-muted-foreground flex items-center gap-1"><HandCoins className="h-3 w-3"/> Biaya Layanan ({store.financialSettings.serviceFeePercentage}%)</span>
                                <span>Rp {serviceFeeAmount.toLocaleString('id-ID')}</span>
                            </div>
                        )}
                    </div>
                    <Separator />

                    <div className="flex justify-between font-bold text-lg">
                        <span>Total</span>
                        <span>Rp {totalAmount.toLocaleString('id-ID')}</span>
                    </div>

                    <Card>
                        <CardHeader className="pb-2">
                            <CardTitle className="text-base">Opsi Pembayaran</CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-2 gap-2">
                             <Button variant={paymentMethod === 'CASHIER' ? 'default' : 'outline'} className="w-full" onClick={() => setPaymentMethod('CASHIER')}>Bayar di Kasir</Button>
                             <Button variant={paymentMethod === 'QRIS' ? 'default' : 'outline'} disabled={!store.qrisImageUrl && !store.qrisPayload && store.qrisCatalogSource !== 'mirahub'} onClick={() => setPaymentMethod('QRIS')}>
                                <QrCodeIcon className="mr-2 h-4 w-4"/> Bayar QRIS
                            </Button>
                        </CardContent>
                    </Card>

                    {loggedInCustomer ? (
                         <Button className="w-full" onClick={handleCreateOrder} disabled={isSubmittingOrder}>
                           {isSubmittingOrder ? <Loader className="animate-spin" /> : <Receipt className="mr-2 h-4 w-4"/>}
                           Konfirmasi & Kirim Pesanan ke Kasir
                         </Button>
                    ) : (
                         <Alert>
                            <ChefHat className="h-4 w-4" />
                            <AlertTitle>Langkah Berikutnya</AlertTitle>
                            <AlertDescription>
                                <Button variant="link" className="p-0 h-auto" onClick={() => {
                                    // Close the sheet before opening the dialog
                                    const closeButton = document.querySelector('button[aria-label="Close"]');
                                    if(closeButton instanceof HTMLElement) closeButton.click();
                                    setIsAuthDialogOpen(true)
                                }}>Masuk/Daftar</Button> untuk mengirim pesanan ini ke kasir.
                            </AlertDescription>
                        </Alert>
                    )}
                </SheetFooter>
                </>
            ) : (
                <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-center">
                    <ShoppingCart className="h-16 w-16 mb-4" />
                    <p className="font-semibold">Keranjang Anda Kosong</p>
                    <p className="text-sm">Tambahkan item dari menu untuk memulai.</p>
                </div>
            )}
        </SheetContent>
        </Sheet>
        
        {store && currentProductContext && (
            <CatalogAIChat 
                store={store}
                productContext={currentProductContext}
                open={isChatOpen}
                onOpenChange={setIsChatOpen}
                initialQuestion={initialChatQuestion}
            />
        )}
        
        {store && <CustomerAuthDialog
            open={isAuthDialogOpen}
            onOpenChange={setIsAuthDialogOpen}
            storeId={store.id}
            onLoginSuccess={handleLoginSuccess}
        />}

        {noteProduct && (
            <NoteDialog
                open={!!noteProduct}
                onOpenChange={() => setNoteProduct(null)}
                note={noteProduct.notes || ''}
                onSave={(newNote) => handleNoteSave(noteProduct.productId, newNote)}
            />
        )}
        <ProductDetailDialog 
            product={selectedProductForDetail}
            open={!!selectedProductForDetail}
            onOpenChange={() => setSelectedProductForDetail(null)}
            onAddToCart={addToCart}
        />
        {(store.qrisImageUrl || store.qrisPayload || store.qrisCatalogSource === 'mirahub' || activeOrder?.catalogQris) && (
            <QrisDialog
                open={isQrisDialogOpen}
                onOpenChange={setIsQrisDialogOpen}
                qrisPayload={store.qrisPayload}
                qrisImageUrl={store.qrisImageUrl}
                storeName={store.name}
                amount={activeOrder?.totalAmount ?? totalAmount}
                catalogQris={activeOrder?.catalogQris}
            />
        )}
        </>
    );
}
