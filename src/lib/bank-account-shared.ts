// Tipe & nilai awal rekening tujuan top-up.
// Dipisah dari bank-account-settings.ts (klien) agar bisa dipakai
// API route server tanpa menginisialisasi Firebase klien.

export type BankAccountSettings = {
    bankName: string;
    accountNumber: string;
    accountHolder: string;
};

export const defaultBankAccountSettings: BankAccountSettings = {
    bankName: 'BANK BCA',
    accountNumber: '6225089802',
    accountHolder: 'PT. ERA MAJU MAPAN BERSAMA PRADANA',
};
