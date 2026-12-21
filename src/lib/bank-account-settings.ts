
'use client';

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';

import { defaultBankAccountSettings } from './bank-account-shared';
import type { BankAccountSettings } from './bank-account-shared';

export { defaultBankAccountSettings };
export type { BankAccountSettings };

/**
 * Fetches Bank Account settings from Firestore.
 * @returns The bank account settings, or default settings if not found.
 */
export async function getBankAccountSettings(): Promise<BankAccountSettings> {
    const settingsDocRef = doc(db, 'appSettings', 'bankAccount');
    try {
        const docSnap = await getDoc(settingsDocRef);

        if (docSnap.exists()) {
            return { ...defaultBankAccountSettings, ...docSnap.data() };
        } else {
            console.warn(`Bank account settings not found, creating document with default values.`);
            await setDoc(settingsDocRef, defaultBankAccountSettings);
            return defaultBankAccountSettings;
        }
    } catch (error) {
        console.error("Error fetching bank account settings:", error);
        return defaultBankAccountSettings;
    }
}
