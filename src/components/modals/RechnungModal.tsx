import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { InvoicePaperPreview } from '../common/InvoicePaperPreview.tsx';
import { CustomerSelectField } from '../common/CustomerSelectField.tsx';
import { InvoiceTemplateSheet } from './InvoiceTemplateSheet.tsx';
import {
  ISSUER_CONTACT_PERSON,
  ResolvedInvoiceData,
  TAX_EXEMPTION_CLAUSE,
  addDaysIso,
  buildLineItemsFromRecords,
  buildMonatspauschaleLineItems,
  buildPaymentTermsClause,
  buildSammelLineItemsFromRecords,
  computeNextCustomerNumber,
  computeNextInvoiceNumber,
  computeServicePeriod,
  detectRecipientSalutation,
  ensureHafnerLogoLoaded,
  extractMonthsForBillingPeriod,
  formatDateDE,
  formatEuro,
  formatQtyTwoDecimals,
  getCustomerBillingRecipient,
  getEffectiveBillingCustomerId,
  getTodayLocalIso,
  replaceIntroSalutation,
  resolveCustomerNumber
} from '../../utils/invoicePdf.ts';
import {
  INTRO_TEMPLATES,
  PAUSCHAL_TITLE_PRESETS,
  PAYMENT_TERMS_TEMPLATES,
  PaymentTermsChoice,
  SavedCustomSnippet,
  TemplateCategory,
  UNIT_OPTIONS,
  loadSavedSnippets,
  parseDecimalInput,
  parseSignedDecimalInput,
  persistSavedSnippets,
  stepCustomerCodeString,
  stepInvoiceCodeString
} from '../../utils/invoiceTemplates.ts';
import {
  InvoiceLineItem,
  InvoiceTypeMode,
  SammelGroupMode
} from '../../types/index.ts';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  EyeOff,
  Mail,
  Minus,
  Percent,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';

type EditorTab = 'basis' | 'inhalt' | 'beleg';

export const RechnungModal: React.FC = () => {
  const {
    activeModal,
    setActiveModal,
    customers,
    properties,
    workRecords,
    invoices,
    selectedCustomerId,
    setSelectedCustomerId,
    selectedInvoiceId,
    preselectedWorkRecordIds,
    setPreselectedWorkRecordIds,
    createInvoiceFromRecords,
    updateInvoice,
    updateCustomer,
    setSelectedInvoiceId
  } = useApp();

  const isEditingExistingInvoice = activeModal === 'RECHNUNG_VOLL_BEARBEITEN';
  const existingInvoiceToEdit = isEditingExistingInvoice
    ? invoices.find((i) => i.id === selectedInvoiceId) || null
    : null;

  const isOpen =
    activeModal === 'RECHNUNG_VORBEREITEN' ||
    activeModal === 'PAUSCHALRECHNUNG_VORBEREITEN' ||
    activeModal === 'SAMMELRECHNUNG_VORBEREITEN' ||
    (isEditingExistingInvoice && Boolean(existingInvoiceToEdit));

  const todayIso = getTodayLocalIso();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  // Navigation (3 klare Schritte)
  const [activeTab, setActiveTab] = useState<EditorTab>('basis');
  const [templateSheetCategory, setTemplateSheetCategory] = useState<TemplateCategory | null>(null);
  const [specialOptionsOpen, setSpecialOptionsOpen] = useState<boolean>(false);

  // Basis-Daten & 4 Abrechnungsmodi
  const [invoiceTypeMode, setInvoiceTypeMode] = useState<InvoiceTypeMode>('standard');
  const [sammelGroupMode, setSammelGroupMode] = useState<SammelGroupMode>('by_service');
  const [hideSubObjectLocations, setHideSubObjectLocations] = useState<boolean>(false);
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [showAllOpenRecords, setShowAllOpenRecords] = useState<boolean>(false);
  const [autoRedirectedFromCustomerName, setAutoRedirectedFromCustomerName] = useState<
    string | null
  >(null);

  // Individuell einstellbarer Leistungszeitraum (Von / Bis + Freitext)
  const [periodStartIso, setPeriodStartIso] = useState<string>('');
  const [periodEndIso, setPeriodEndIso] = useState<string>('');
  const [customServicePeriod, setCustomServicePeriod] = useState<string>('');

  // Pauschal-Felder (Gesamtpauschale & Monatspauschale)
  const [pauschalAmountStr, setPauschalAmountStr] = useState<string>('');
  const [pauschalDescription, setPauschalDescription] = useState<string>(
    PAUSCHAL_TITLE_PRESETS[0]
  );
  const [pauschalAmountManuallyEdited, setPauschalAmountManuallyEdited] = useState<boolean>(false);

  // Positionen & Rabatt (alle Positionen vor der Erstellung frei bearbeitbar)
  const [lineItemOverrides, setLineItemOverrides] = useState<
    Record<string, Partial<InvoiceLineItem>>
  >({});
  const [customFreeItems, setCustomFreeItems] = useState<InvoiceLineItem[]>([]);
  const [orderedItemIds, setOrderedItemIds] = useState<string[]>([]);
  const [hiddenBaseItemIds, setHiddenBaseItemIds] = useState<string[]>([]);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [positionCalcState, setPositionCalcState] = useState<
    Record<string, { qty: string; unit: string; unitPrice: string }>
  >({});

  const [discountOpen, setDiscountOpen] = useState<boolean>(false);
  const [discountMode, setDiscountMode] = useState<'percent' | 'euro'>('percent');
  const [discountPercentStr, setDiscountPercentStr] = useState<string>('');
  const [discountEuroStr, setDiscountEuroStr] = useState<string>('');
  const [discountLabelStr, setDiscountLabelStr] = useState<string>('Treuenachlass / Rabatt');

  // Texte & Zahlungsziel
  const [paymentChoice, setPaymentChoice] = useState<PaymentTermsChoice>('14');
  const [customSubjectText, setCustomSubjectText] = useState<string>('');
  const [customIntroText, setCustomIntroText] = useState<string>('');
  const [customPaymentTermsText, setCustomPaymentTermsText] = useState<string>('');
  const [customClosingText, setCustomClosingText] = useState<string>('');
  const [customTaxNoteText, setCustomTaxNoteText] = useState<string>(TAX_EXEMPTION_CLAUSE);
  const [customFooterGreetingText, setCustomFooterGreetingText] = useState<string>(
    `Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`
  );
  const [savedSnippets, setSavedSnippets] = useState<SavedCustomSnippet[]>(() =>
    loadSavedSnippets()
  );

  // Kopfdaten & Spezialfälle (Tab 3 eingeklappt)
  const [issueDate, setIssueDate] = useState<string>(todayIso);
  const [customDueDateIso, setCustomDueDateIso] = useState<string>('');
  const [invoiceNumberStr, setInvoiceNumberStr] = useState<string>('');
  const [invoiceNumManuallyChanged, setInvoiceNumManuallyChanged] = useState<boolean>(false);
  const [customerNumberStr, setCustomerNumberStr] = useState<string>('');
  const [customRecipientName, setCustomRecipientName] = useState<string>('');
  const [customRecipientAddition, setCustomRecipientAddition] = useState<string>('');
  const [customRecipientStreet, setCustomRecipientStreet] = useState<string>('');
  const [customRecipientZip, setCustomRecipientZip] = useState<string>('');
  const [customRecipientCity, setCustomRecipientCity] = useState<string>('');
  const [customRecipientCountry, setCustomRecipientCountry] = useState<string>('Österreich');
  const [customContactPerson, setCustomContactPerson] = useState<string>(ISSUER_CONTACT_PERSON);
  const [customReferenceText, setCustomReferenceText] = useState<string>('');
  const [selectedMergeInvoiceIds, setSelectedMergeInvoiceIds] = useState<string[]>([]);

  const isGesamtpauschale = invoiceTypeMode === 'pauschal';
  const isMonatspauschale = invoiceTypeMode === 'monatspauschale';
  const isAnyPauschalMode = isGesamtpauschale || isMonatspauschale;
  const isSammelMode = invoiceTypeMode === 'sammel';

  const switchTab = (next: EditorTab) => {
    setActiveTab(next);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resolveCustomerDefaultNumber = (custId: string | null): string => {
    if (!custId) return computeNextCustomerNumber(customers);
    const cust = customers.find((c) => c.id === custId);
    if (cust?.customer_number?.trim()) return cust.customer_number.trim();
    return resolveCustomerNumber(custId, customers);
  };

  const syncRecipientFieldsFromCustomer = (custId: string | null) => {
    const cust = customers.find((c) => c.id === custId);
    setCustomRecipientName(cust?.name || '');
    setCustomRecipientAddition('');
    setCustomRecipientStreet(cust?.street || '');
    setCustomRecipientZip(cust?.zip || '');
    setCustomRecipientCity(cust?.city || '');
    setCustomRecipientCountry('Österreich');
  };

  const applyRecipientSelection = (
    targetCustomerId: string | null,
    resetRecordSelection: boolean
  ) => {
    if (!targetCustomerId) return;
    const rawCustomer = customers.find((c) => c.id === targetCustomerId);
    const divergent = getCustomerBillingRecipient(rawCustomer, customers);
    const effectiveRecipient = divergent || rawCustomer;
    const effectiveId = effectiveRecipient?.id || targetCustomerId;

    if (divergent && rawCustomer && divergent.id !== rawCustomer.id) {
      setAutoRedirectedFromCustomerName(rawCustomer.name);
    } else {
      setAutoRedirectedFromCustomerName(null);
    }

    setSelectedCustomerId(effectiveId);
    setCustomerNumberStr(resolveCustomerDefaultNumber(effectiveId));
    syncRecipientFieldsFromCustomer(effectiveId);
    setHideSubObjectLocations(Boolean(effectiveRecipient?.hide_sub_object_locations_on_invoice));

    const salutation = detectRecipientSalutation(
      effectiveRecipient?.name || '',
      effectiveRecipient
    ).salutationLine;
    setCustomIntroText((prev) =>
      replaceIntroSalutation(prev.trim() ? prev : INTRO_TEMPLATES[0].text, salutation)
    );

    if (resetRecordSelection) {
      const openForRecipient = workRecords
        .filter(
          (w) =>
            getEffectiveBillingCustomerId(w, customers) === effectiveId &&
            !w.settlement_id &&
            !w.is_lcr
        )
        .map((w) => w.id);
      setSelectedRecordIds(openForRecipient);
      setLineItemOverrides({});
      setHiddenBaseItemIds([]);
      setOrderedItemIds([]);
    }
  };

  // Initialisierung beim Öffnen
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      void ensureHafnerLogoLoaded();
      const today = getTodayLocalIso();
      setSavedSnippets(loadSavedSnippets());
      setTemplateSheetCategory(null);
      setSpecialOptionsOpen(false);
      setExpandedItemId(null);

      // FALL A: Bestehende Rechnung bearbeiten
      if (isEditingExistingInvoice && existingInvoiceToEdit) {
        const inv = existingInvoiceToEdit;
        const cust = customers.find((c) => c.id === inv.customer_id);
        const boundIds = workRecords
          .filter((w) => w.settlement_id === inv.id || inv.work_record_ids.includes(w.id))
          .map((w) => w.id);

        setSelectedCustomerId(inv.customer_id);
        setSelectedRecordIds(boundIds);
        setIssueDate(inv.issue_date || today);
        setCustomDueDateIso(inv.due_date || addDaysIso(inv.issue_date || today, 14));
        setInvoiceNumberStr(inv.invoice_number);
        setInvoiceNumManuallyChanged(true);
        setCustomerNumberStr(
          inv.customer_number?.trim() || resolveCustomerDefaultNumber(inv.customer_id)
        );

        const resolvedMode: InvoiceTypeMode =
          inv.invoice_type ||
          (inv.is_pauschal
            ? 'pauschal'
            : (inv.merged_invoice_ids && inv.merged_invoice_ids.length > 0) || boundIds.length > 1
              ? 'sammel'
              : 'standard');
        setInvoiceTypeMode(resolvedMode);
        setSammelGroupMode(
          inv.sammel_group_mode && inv.sammel_group_mode !== 'chronological'
            ? inv.sammel_group_mode
            : 'by_service'
        );
        setHideSubObjectLocations(
          inv.hide_sub_object_locations ?? Boolean(cust?.hide_sub_object_locations_on_invoice)
        );
        setPaymentChoice(inv.paid_in_cash ? 'cash' : '14');
        setPeriodStartIso('');
        setPeriodEndIso('');
        setCustomServicePeriod(inv.service_period || '');
        setCustomSubjectText(inv.subject_text || '');
        setCustomIntroText(
          inv.intro_text ||
            replaceIntroSalutation(
              INTRO_TEMPLATES[0].text,
              detectRecipientSalutation(inv.billing_customer_name, cust).salutationLine
            )
        );
        setCustomPaymentTermsText(inv.payment_terms_text || '');
        setCustomClosingText(inv.closing_text || '');
        setCustomTaxNoteText(
          inv.tax_note_text !== undefined ? inv.tax_note_text : TAX_EXEMPTION_CLAUSE
        );
        setCustomFooterGreetingText(
          inv.footer_greeting_text || `Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`
        );

        setCustomRecipientName(inv.billing_customer_name || cust?.name || '');
        setCustomRecipientAddition(inv.recipient_addition || '');
        setCustomRecipientStreet(inv.recipient_street ?? cust?.street ?? '');
        setCustomRecipientZip(inv.recipient_zip ?? cust?.zip ?? '');
        setCustomRecipientCity(inv.recipient_city ?? cust?.city ?? '');
        setCustomRecipientCountry(inv.recipient_country || 'Österreich');
        setCustomContactPerson(inv.contact_person || ISSUER_CONTACT_PERSON);
        setCustomReferenceText(inv.reference_text || '');

        if (resolvedMode === 'pauschal' || resolvedMode === 'monatspauschale') {
          setPauschalAmountStr(
            inv.total_amount.toLocaleString('de-DE', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })
          );
          setPauschalAmountManuallyEdited(true);
          const rawFirstDesc = inv.line_items?.[0]?.description || PAUSCHAL_TITLE_PRESETS[0];
          const cleanedBase =
            resolvedMode === 'monatspauschale'
              ? rawFirstDesc.replace(/\s*–\s*[A-Za-zÄÖÜäöü]+\s+\d{4}$/, '')
              : rawFirstDesc;
          setPauschalDescription(cleanedBase);
        } else {
          setPauschalAmountStr('');
          setPauschalAmountManuallyEdited(false);
        }

        const nextOverrides: Record<string, Partial<InvoiceLineItem>> = {};
        const nextFree: InvoiceLineItem[] = [];
        const nextOrder: string[] = [];
        for (const li of inv.line_items || []) {
          nextOrder.push(li.id);
          if (li.id.startsWith('free-')) {
            nextFree.push(li);
          } else {
            nextOverrides[li.id] = {
              description: li.description,
              quantity_label: li.quantity_label,
              unit_price_label: li.unit_price_label,
              amount: li.amount
            };
          }
        }
        setLineItemOverrides(nextOverrides);
        setCustomFreeItems(nextFree);
        setOrderedItemIds(nextOrder);
        setHiddenBaseItemIds([]);
        setSelectedMergeInvoiceIds([]);
        setDiscountOpen(false);
        setDiscountPercentStr('');
        setDiscountEuroStr('');
        setShowAllOpenRecords(false);
        setAutoRedirectedFromCustomerName(null);
        setActiveTab('inhalt');
        wasOpenRef.current = true;
        return;
      }

      // FALL B: Neue Rechnung
      const openInPauschalMode = activeModal === 'PAUSCHALRECHNUNG_VORBEREITEN';
      const openInSammelMode = activeModal === 'SAMMELRECHNUNG_VORBEREITEN';
      setIssueDate(today);
      setCustomDueDateIso('');
      const nextInv = computeNextInvoiceNumber(invoices, today);
      setInvoiceNumberStr(nextInv.formatted);
      setInvoiceNumManuallyChanged(false);

      let initialCustId = selectedCustomerId;
      const validPreselected = preselectedWorkRecordIds.filter((id) =>
        workRecords.some((w) => w.id === id && !w.settlement_id && !w.is_lcr)
      );

      if (validPreselected.length > 0) {
        const firstRec = workRecords.find((w) => w.id === validPreselected[0]);
        if (firstRec) {
          initialCustId = getEffectiveBillingCustomerId(firstRec, customers);
        }
      }

      if (!initialCustId) {
        const firstWithOpen = customers.find((c) =>
          workRecords.some(
            (w) =>
              getEffectiveBillingCustomerId(w, customers) === c.id &&
              !w.settlement_id &&
              !w.is_lcr
          )
        );
        initialCustId = firstWithOpen?.id || customers[0]?.id || null;
      } else {
        const rawCust = customers.find((c) => c.id === initialCustId);
        const divergent = getCustomerBillingRecipient(rawCust, customers);
        if (divergent && rawCust && divergent.id !== rawCust.id) {
          initialCustId = divergent.id;
          setAutoRedirectedFromCustomerName(rawCust.name);
        } else {
          setAutoRedirectedFromCustomerName(null);
        }
      }

      if (initialCustId && initialCustId !== selectedCustomerId) {
        setSelectedCustomerId(initialCustId);
      }

      const initialCust = customers.find((c) => c.id === initialCustId);
      setCustomerNumberStr(resolveCustomerDefaultNumber(initialCustId));
      syncRecipientFieldsFromCustomer(initialCustId);
      setHideSubObjectLocations(Boolean(initialCust?.hide_sub_object_locations_on_invoice));
      setCustomContactPerson(ISSUER_CONTACT_PERSON);
      setCustomReferenceText('');

      const initialRecordIds =
        validPreselected.length > 0
          ? validPreselected
          : workRecords
              .filter(
                (w) =>
                  initialCustId &&
                  getEffectiveBillingCustomerId(w, customers) === initialCustId &&
                  !w.settlement_id &&
                  !w.is_lcr
              )
              .map((w) => w.id);
      setSelectedRecordIds(initialRecordIds);

      const initialMode: InvoiceTypeMode = openInPauschalMode
        ? 'pauschal'
        : openInSammelMode
          ? 'sammel'
          : 'standard';
      setInvoiceTypeMode(initialMode);
      setSammelGroupMode('by_service');

      setPaymentChoice('14');
      setCustomPaymentTermsText('');
      setPeriodStartIso('');
      setPeriodEndIso('');
      setCustomServicePeriod('');
      setCustomSubjectText('');
      setCustomClosingText('');
      setCustomTaxNoteText(TAX_EXEMPTION_CLAUSE);
      setCustomFooterGreetingText(`Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`);

      const salutation = detectRecipientSalutation(
        initialCust?.name || '',
        initialCust
      ).salutationLine;
      const defaultIntroTpl = openInPauschalMode
        ? INTRO_TEMPLATES.find((t) => t.key === 'pauschal') || INTRO_TEMPLATES[0]
        : openInSammelMode
          ? INTRO_TEMPLATES.find((t) => t.key === 'sammel') || INTRO_TEMPLATES[0]
          : INTRO_TEMPLATES[0];
      setCustomIntroText(replaceIntroSalutation(defaultIntroTpl.text, salutation));

      setPauschalAmountStr('');
      setPauschalDescription(PAUSCHAL_TITLE_PRESETS[0]);
      setPauschalAmountManuallyEdited(false);
      setSelectedMergeInvoiceIds([]);
      setLineItemOverrides({});
      setCustomFreeItems([]);
      setOrderedItemIds([]);
      setHiddenBaseItemIds([]);
      setPositionCalcState({});
      setDiscountOpen(false);
      setDiscountMode('percent');
      setDiscountPercentStr('');
      setDiscountEuroStr('');
      setDiscountLabelStr('Treuenachlass / Rabatt');
      setShowAllOpenRecords(false);
      setActiveTab('basis');
      wasOpenRef.current = true;
    } else if (!isOpen) {
      wasOpenRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeModal, existingInvoiceToEdit?.id]);

  // Wenn hideSubObjectLocations aktiviert wird und Sammel-Modus auf by_object steht → sauber auf by_service wechseln
  useEffect(() => {
    if (hideSubObjectLocations && sammelGroupMode === 'by_object') {
      setSammelGroupMode('by_service');
    }
  }, [hideSubObjectLocations, sammelGroupMode]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);

  const openRecordsForCustomer = useMemo(
    () =>
      workRecords
        .filter((w) => {
          const isBoundToEdited =
            isEditingExistingInvoice &&
            existingInvoiceToEdit &&
            (w.settlement_id === existingInvoiceToEdit.id ||
              existingInvoiceToEdit.work_record_ids.includes(w.id));
          if (w.is_lcr) return false;
          if (w.settlement_id && !isBoundToEdited) return false;
          if (showAllOpenRecords) return true;
          return (
            getEffectiveBillingCustomerId(w, customers) === selectedCustomerId || isBoundToEdited
          );
        })
        .sort((a, b) => a.work_date.localeCompare(b.work_date)),
    [
      workRecords,
      isEditingExistingInvoice,
      existingInvoiceToEdit,
      showAllOpenRecords,
      customers,
      selectedCustomerId
    ]
  );

  // Prüfen, ob Sub-Aufträge oder mehrere Objekte im Spiel sind
  const subObjectSummary = useMemo(() => {
    const names = new Set<string>();
    let subCount = 0;
    for (const rec of openRecordsForCustomer) {
      const isSubCust = !!selectedCustomerId && rec.customer_id !== selectedCustomerId;
      const origCust = isSubCust ? customers.find((c) => c.id === rec.customer_id) : undefined;
      const prop = rec.property_id ? properties.find((p) => p.id === rec.property_id) : undefined;
      if (isSubCust || prop) {
        subCount++;
        if (origCust && prop && prop.name !== origCust.name) {
          names.add(`${origCust.name} – ${prop.name}`);
        } else if (prop) {
          names.add(prop.name);
        } else if (origCust) {
          names.add(origCust.name);
        }
      }
    }
    return { subCount, names: Array.from(names) };
  }, [openRecordsForCustomer, selectedCustomerId, customers, properties]);

  // Zusammenführbare bestehende Rechnungen (Spezialfälle)
  const mergeableInvoices = useMemo(
    () =>
      invoices
        .filter((inv) => {
          if (inv.is_storno || inv.status === 'cancelled') return false;
          if (
            isEditingExistingInvoice &&
            existingInvoiceToEdit &&
            inv.id === existingInvoiceToEdit.id
          )
            return false;
          return inv.customer_id === selectedCustomerId;
        })
        .sort((a, b) => b.issue_date.localeCompare(a.issue_date)),
    [invoices, isEditingExistingInvoice, existingInvoiceToEdit, selectedCustomerId]
  );

  const selectedRecords = openRecordsForCustomer.filter((w) => selectedRecordIds.includes(w.id));
  const selectedMergedInvoices = mergeableInvoices.filter((inv) =>
    selectedMergeInvoiceIds.includes(inv.id)
  );

  const recordsFromMergedInvoices = workRecords.filter(
    (w) =>
      selectedMergedInvoices.some(
        (inv) => inv.work_record_ids.includes(w.id) || w.settlement_id === inv.id
      ) && !selectedRecords.some((sr) => sr.id === w.id)
  );
  const allCombinedRecords = [...selectedRecords, ...recordsFromMergedInvoices];

  // Zahlungsziel-Daten
  const activePaymentPreset =
    PAYMENT_TERMS_TEMPLATES.find((p) => p.key === paymentChoice) || PAYMENT_TERMS_TEMPLATES[0];
  const isPaidInCash = activePaymentPreset.paidInCash;
  const dueDays = activePaymentPreset.dueDays;
  const dueIso = customDueDateIso.trim() || addDaysIso(issueDate, dueDays);

  const invoicesForAutoNumber =
    selectedMergeInvoiceIds.length > 0
      ? invoices.filter((i) => !selectedMergeInvoiceIds.includes(i.id))
      : invoices;
  const autoNextInvoice = computeNextInvoiceNumber(invoicesForAutoNumber, issueDate);
  const effectiveInvoiceNumber = invoiceNumberStr.trim() || autoNextInvoice.formatted;

  const isDuplicateInvoiceNumber = invoices.some(
    (i) =>
      !i.is_storno &&
      !selectedMergeInvoiceIds.includes(i.id) &&
      (!isEditingExistingInvoice || i.id !== existingInvoiceToEdit?.id) &&
      i.invoice_number.trim().toLowerCase() === effectiveInvoiceNumber.toLowerCase()
  );

  const effectiveCustomerNumber =
    customerNumberStr.trim() || resolveCustomerDefaultNumber(selectedCustomerId);

  // Leistungszeitraum (aus Von-Bis, Freitext oder ausgewählten Arbeiten)
  const autoServicePeriod = computeServicePeriod(allCombinedRecords, issueDate);
  const computedRangeServicePeriod =
    periodStartIso && periodEndIso
      ? periodStartIso === periodEndIso
        ? formatDateDE(periodStartIso)
        : `${formatDateDE(periodStartIso)} - ${formatDateDE(periodEndIso)}`
      : periodStartIso
        ? `ab ${formatDateDE(periodStartIso)}`
        : periodEndIso
          ? `bis ${formatDateDE(periodEndIso)}`
          : '';
  const effectiveServicePeriod =
    customServicePeriod.trim() || computedRangeServicePeriod || autoServicePeriod;

  const issueDateFormatted = formatDateDE(issueDate);
  const [curYearNum, curMonthNum] = issueDate.split('-').map((n) => parseInt(n, 10));
  const monthNames = [
    'Januar',
    'Februar',
    'März',
    'April',
    'Mai',
    'Juni',
    'Juli',
    'August',
    'September',
    'Oktober',
    'November',
    'Dezember'
  ];
  const currentMonthLabel =
    curYearNum && curMonthNum ? `${monthNames[curMonthNum - 1]} ${curYearNum}` : '';
  const prevMonthDate =
    curYearNum && curMonthNum ? new Date(curYearNum, curMonthNum - 2, 1) : new Date();
  const prevMonthLabel = `${monthNames[prevMonthDate.getMonth()]} ${prevMonthDate.getFullYear()}`;
  const currentMonthPrefix = issueDate.slice(0, 7);
  const prevMonthPrefix = `${prevMonthDate.getFullYear()}-${String(
    prevMonthDate.getMonth() + 1
  ).padStart(2, '0')}`;

  // Basis-Positionen aus ausgewählten Arbeiten erzeugen (Original-Arbeiten bleiben unverändert!)
  const mergedWithoutRecordsItems: InvoiceLineItem[] = [];
  for (const inv of selectedMergedInvoices) {
    const hasLinkedRecs =
      inv.work_record_ids.length > 0 || workRecords.some((w) => w.settlement_id === inv.id);
    if (!hasLinkedRecs) {
      if (inv.line_items && inv.line_items.length > 0) {
        mergedWithoutRecordsItems.push(
          ...inv.line_items.map((li, idx) => ({
            ...li,
            id: `merged-${inv.id}-${idx}`
          }))
        );
      } else {
        mergedWithoutRecordsItems.push({
          id: `merged-${inv.id}`,
          description: `Übernommen aus ${inv.invoice_number} (${formatDateDE(inv.issue_date)})`,
          quantity_label: '1,00 Psch',
          unit_price_label: formatEuro(inv.total_amount),
          amount: inv.total_amount
        });
      }
    }
  }

  const singleRecordLineItems = buildLineItemsFromRecords(
    allCombinedRecords,
    mergedWithoutRecordsItems,
    {
      billingCustomerId: selectedCustomerId || undefined,
      customers,
      properties,
      hideSubObjectLocations
    }
  );

  const sammelLineItems = buildSammelLineItemsFromRecords(
    allCombinedRecords,
    mergedWithoutRecordsItems,
    sammelGroupMode,
    {
      billingCustomerId: selectedCustomerId || undefined,
      customers,
      properties,
      hideSubObjectLocations
    }
  );

  const computedSumFromBase =
    Math.round(singleRecordLineItems.reduce((sum, li) => sum + li.amount, 0) * 100) / 100;

  const parsedPauschalAmount = pauschalAmountManuallyEdited
    ? parseDecimalInput(pauschalAmountStr)
    : computedSumFromBase > 0
      ? computedSumFromBase
      : parseDecimalInput(pauschalAmountStr);

  // Monate des gewählten Abrechnungszeitraums für die Monatspauschale ermitteln
  const billingMonths = useMemo(
    () =>
      extractMonthsForBillingPeriod(
        periodStartIso,
        periodEndIso,
        allCombinedRecords,
        issueDate
      ),
    [periodStartIso, periodEndIso, allCombinedRecords, issueDate]
  );

  const gesamtpauschaleLineItems: InvoiceLineItem[] = [
    {
      id: 'li-pauschal-main',
      description: pauschalDescription.trim() || PAUSCHAL_TITLE_PRESETS[0],
      quantity_label: '1,00 Psch',
      unit_price_label: formatEuro(parsedPauschalAmount),
      amount: parsedPauschalAmount
    }
  ];

  const monatspauschaleLineItems: InvoiceLineItem[] = useMemo(
    () =>
      buildMonatspauschaleLineItems(
        parsedPauschalAmount,
        billingMonths,
        pauschalDescription.trim() || PAUSCHAL_TITLE_PRESETS[1]
      ),
    [parsedPauschalAmount, billingMonths, pauschalDescription]
  );

  const baseLineItemsRaw: InvoiceLineItem[] =
    invoiceTypeMode === 'sammel'
      ? sammelLineItems
      : invoiceTypeMode === 'pauschal'
        ? gesamtpauschaleLineItems
        : invoiceTypeMode === 'monatspauschale'
          ? monatspauschaleLineItems
          : singleRecordLineItems;

  const visibleBaseItems = baseLineItemsRaw.filter((li) => !hiddenBaseItemIds.includes(li.id));

  const combinedEditableItemsRaw: InvoiceLineItem[] = [
    ...visibleBaseItems.map((li) => {
      const ov = lineItemOverrides[li.id];
      return ov ? { ...li, ...ov } : li;
    }),
    ...customFreeItems
  ];

  // Bestehende gespeicherte Positionen bei Bearbeitung erhalten, falls sie eigene IDs haben
  if (isEditingExistingInvoice && existingInvoiceToEdit?.line_items) {
    for (const savedLi of existingInvoiceToEdit.line_items) {
      const alreadyPresent = combinedEditableItemsRaw.some((x) => x.id === savedLi.id);
      const wasDeleted = hiddenBaseItemIds.includes(savedLi.id);
      if (!alreadyPresent && !wasDeleted && !savedLi.id.startsWith('free-')) {
        const ov = lineItemOverrides[savedLi.id];
        combinedEditableItemsRaw.push(ov ? { ...savedLi, ...ov } : savedLi);
      }
    }
  }

  const orderedEditableItems: InvoiceLineItem[] =
    orderedItemIds.length > 0
      ? [
          ...orderedItemIds
            .map((id) => combinedEditableItemsRaw.find((it) => it.id === id))
            .filter((it): it is InvoiceLineItem => Boolean(it)),
          ...combinedEditableItemsRaw.filter((it) => !orderedItemIds.includes(it.id))
        ]
      : combinedEditableItemsRaw;

  const subtotalBeforeDiscount =
    Math.round(orderedEditableItems.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;

  const parsedDiscountPercent = parseDecimalInput(discountPercentStr);
  const parsedDiscountEuro = parseDecimalInput(discountEuroStr);
  const discountLineItems: InvoiceLineItem[] = [];

  if (discountOpen) {
    if (discountMode === 'percent' && parsedDiscountPercent > 0 && subtotalBeforeDiscount > 0) {
      const discAmt =
        -Math.round(subtotalBeforeDiscount * (parsedDiscountPercent / 100) * 100) / 100;
      discountLineItems.push({
        id: 'extra-discount',
        description: `${discountLabelStr.trim() || 'Rabatt'} (${parsedDiscountPercent.toLocaleString('de-DE')} %)`,
        quantity_label: `-${parsedDiscountPercent.toLocaleString('de-DE')} %`,
        unit_price_label: formatEuro(discAmt),
        amount: discAmt
      });
    } else if (discountMode === 'euro' && parsedDiscountEuro > 0) {
      const discAmt = -Math.round(parsedDiscountEuro * 100) / 100;
      discountLineItems.push({
        id: 'extra-discount',
        description: discountLabelStr.trim() || 'Rabatt / Nachlass',
        quantity_label: '1,00 Psch',
        unit_price_label: formatEuro(discAmt),
        amount: discAmt
      });
    }
  }

  const draftLineItems: InvoiceLineItem[] = [...orderedEditableItems, ...discountLineItems];
  const totalAmount =
    Math.round(draftLineItems.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;

  // Platzhalter auflösen
  const effectiveRecipientName = customRecipientName.trim() || selectedCustomer?.name || 'Kunde';
  const resolvePlaceholders = (raw: string): string => {
    if (!raw) return '';
    return raw
      .replace(/\{RECHNUNGSNUMMER\}/gi, effectiveInvoiceNumber)
      .replace(/\{ZEITRAUM\}/gi, effectiveServicePeriod)
      .replace(/\{MONAT\}/gi, currentMonthLabel)
      .replace(/\{KUNDENNAME\}/gi, effectiveRecipientName)
      .replace(/\{FAELLIGKEIT\}/gi, formatDateDE(dueIso))
      .replace(/\{GESAMTBETRAG\}/gi, formatEuro(totalAmount));
  };

  const effectivePaymentTermsText =
    customPaymentTermsText.trim() ||
    activePaymentPreset.text ||
    buildPaymentTermsClause(dueDays, isPaidInCash);

  const detectedSalutation = detectRecipientSalutation(effectiveRecipientName, selectedCustomer);
  const currentIntroFirstLine = (customIntroText.split(/\r?\n/)[0] || '').trim();

  const previewData: ResolvedInvoiceData = {
    invoiceNumber: effectiveInvoiceNumber,
    issueDateIso: issueDate,
    issueDateFormatted,
    dueDateIso: dueIso,
    dueDateFormatted: formatDateDE(dueIso),
    customerNumber: effectiveCustomerNumber,
    contactPerson: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
    referenceText: customReferenceText.trim() || undefined,
    recipientName: effectiveRecipientName,
    recipientAddition: customRecipientAddition.trim() || undefined,
    recipientStreet: customRecipientStreet.trim(),
    recipientZip: customRecipientZip.trim(),
    recipientCity: customRecipientCity.trim(),
    recipientCountry: customRecipientCountry.trim() || 'Österreich',
    servicePeriod: effectiveServicePeriod,
    subjectText: resolvePlaceholders(customSubjectText.trim()) || undefined,
    introText: resolvePlaceholders(customIntroText.trim()) || undefined,
    closingText: resolvePlaceholders(customClosingText.trim()) || undefined,
    taxNoteText: customTaxNoteText,
    footerGreetingText: customFooterGreetingText.trim() || undefined,
    invoiceType: invoiceTypeMode,
    sammelGroupMode: isSammelMode ? sammelGroupMode : undefined,
    isPauschal: isAnyPauschalMode,
    lineItems:
      draftLineItems.length > 0
        ? draftLineItems
        : [
            {
              id: 'placeholder',
              description: 'Noch keine Position ausgewählt',
              quantity_label: '0,00 Std',
              unit_price_label: '0,00 EUR',
              amount: 0
            }
          ],
    totalAmount,
    isStorno: false,
    stornoReason: null,
    paymentTermsText: resolvePlaceholders(effectivePaymentTermsText),
    isPaidInCash
  };

  if (!isOpen) return null;

  // --- Handler ---
  const handleSwitchInvoiceTypeMode = (nextMode: InvoiceTypeMode) => {
    setInvoiceTypeMode(nextMode);
    if (!isEditingExistingInvoice) {
      setLineItemOverrides({});
      setHiddenBaseItemIds([]);
      setOrderedItemIds([]);
    }

    if (
      (nextMode === 'pauschal' || nextMode === 'monatspauschale') &&
      !pauschalAmountManuallyEdited &&
      computedSumFromBase > 0
    ) {
      setPauschalAmountStr(
        computedSumFromBase.toLocaleString('de-DE', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        })
      );
    }

    if (
      nextMode === 'monatspauschale' &&
      pauschalDescription === PAUSCHAL_TITLE_PRESETS[0]
    ) {
      setPauschalDescription(PAUSCHAL_TITLE_PRESETS[1]);
    } else if (
      nextMode === 'pauschal' &&
      pauschalDescription === PAUSCHAL_TITLE_PRESETS[1]
    ) {
      setPauschalDescription(PAUSCHAL_TITLE_PRESETS[0]);
    }

    const targetIntroKey =
      nextMode === 'sammel'
        ? 'sammel'
        : nextMode === 'pauschal' || nextMode === 'monatspauschale'
          ? 'pauschal'
          : 'standard';
    const tpl = INTRO_TEMPLATES.find((t) => t.key === targetIntroKey);
    if (tpl && !isEditingExistingInvoice) {
      setCustomIntroText(replaceIntroSalutation(tpl.text, detectedSalutation.salutationLine));
    }
  };

  const handleToggleHideSubLocations = (nextHidden: boolean) => {
    setHideSubObjectLocations(nextHidden);
    if (!isEditingExistingInvoice) {
      setLineItemOverrides({});
    }
  };

  const handleSaveHidePreferenceOnCustomer = () => {
    if (!selectedCustomer) return;
    updateCustomer(selectedCustomer.id, {
      hide_sub_object_locations_on_invoice: hideSubObjectLocations
    });
  };

  const handleSelectPaymentChoice = (nextChoice: PaymentTermsChoice) => {
    setPaymentChoice(nextChoice);
    const tpl = PAYMENT_TERMS_TEMPLATES.find((p) => p.key === nextChoice);
    setCustomPaymentTermsText(tpl ? tpl.text : '');
    setCustomDueDateIso('');
  };

  const handleIssueDateChange = (nextDate: string) => {
    setIssueDate(nextDate);
    setCustomDueDateIso('');
    if (!invoiceNumManuallyChanged && !isEditingExistingInvoice) {
      setInvoiceNumberStr(computeNextInvoiceNumber(invoicesForAutoNumber, nextDate).formatted);
    }
  };

  const toggleRecord = (id: string) => {
    setSelectedRecordIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const applyPeriodDateRange = (startIso: string, endIso: string) => {
    setPeriodStartIso(startIso);
    setPeriodEndIso(endIso);
    if (startIso && endIso) {
      setCustomServicePeriod(
        startIso === endIso
          ? formatDateDE(startIso)
          : `${formatDateDE(startIso)} - ${formatDateDE(endIso)}`
      );
      const matched = openRecordsForCustomer
        .filter((w) => w.work_date >= startIso && w.work_date <= endIso)
        .map((w) => w.id);
      if (matched.length > 0) {
        setSelectedRecordIds(matched);
      }
    }
  };

  const selectRecordsByMonth = (monthPrefix: string, monthLabel: string) => {
    const [yStr, mStr] = monthPrefix.split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const lastDay = y && m ? new Date(y, m, 0).getDate() : 30;
    const startIso = `${monthPrefix}-01`;
    const endIso = `${monthPrefix}-${String(lastDay).padStart(2, '0')}`;
    setPeriodStartIso(startIso);
    setPeriodEndIso(endIso);
    setCustomServicePeriod(monthLabel);

    const matched = openRecordsForCustomer
      .filter((w) => w.work_date.startsWith(monthPrefix))
      .map((w) => w.id);
    if (matched.length > 0) {
      setSelectedRecordIds(matched);
    }
  };

  // Positionen-Editor-Hilfsfunktionen
  const ensureOrderedIds = (): string[] => orderedEditableItems.map((it) => it.id);

  const updateEditableItem = (id: string, patch: Partial<InvoiceLineItem>) => {
    if (customFreeItems.some((it) => it.id === id)) {
      setCustomFreeItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    } else {
      setLineItemOverrides((prev) => ({
        ...prev,
        [id]: { ...(prev[id] || {}), ...patch }
      }));
    }
  };

  const addNewFreePosition = (pos: { description: string; unit: string; unitPrice: number }) => {
    const newId = `free-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: InvoiceLineItem = {
      id: newId,
      description: pos.description || 'Neue Leistung',
      quantity_label: `1,00 ${pos.unit}`,
      unit_price_label: formatEuro(pos.unitPrice),
      amount: pos.unitPrice
    };
    const currentIds = ensureOrderedIds();
    setCustomFreeItems((prev) => [...prev, newItem]);
    setOrderedItemIds([...currentIds, newId]);
    setPositionCalcState((prev) => ({
      ...prev,
      [newId]: {
        qty: '1',
        unit: pos.unit,
        unitPrice: String(pos.unitPrice).replace('.', ',')
      }
    }));
    setExpandedItemId(newId);
  };

  const duplicateItem = (item: InvoiceLineItem) => {
    const newId = `free-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const copy: InvoiceLineItem = { ...item, id: newId };
    const currentIds = ensureOrderedIds();
    const idx = currentIds.indexOf(item.id);
    const nextIds = [...currentIds];
    nextIds.splice(idx + 1, 0, newId);
    setCustomFreeItems((prev) => [...prev, copy]);
    setOrderedItemIds(nextIds);
    setExpandedItemId(newId);
  };

  const deleteItem = (id: string) => {
    if (customFreeItems.some((it) => it.id === id)) {
      setCustomFreeItems((prev) => prev.filter((it) => it.id !== id));
    } else {
      setHiddenBaseItemIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
    setOrderedItemIds((prev) => prev.filter((x) => x !== id));
    if (expandedItemId === id) setExpandedItemId(null);
  };

  const moveItem = (id: string, dir: -1 | 1) => {
    const ids = ensureOrderedIds();
    const idx = ids.indexOf(id);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
    const next = [...ids];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    setOrderedItemIds(next);
  };

  const getCalcValuesForItem = (item: InvoiceLineItem) => {
    if (positionCalcState[item.id]) return positionCalcState[item.id];
    const qtyMatch = item.quantity_label.trim().match(/^([\d.,]+)\s*(.*)$/);
    const qty = qtyMatch ? qtyMatch[1] : '1';
    const unit = qtyMatch && qtyMatch[2] ? qtyMatch[2].trim() : 'Std';
    const priceMatch = item.unit_price_label.match(/([\d.,]+)/);
    const unitPrice = priceMatch ? priceMatch[1] : String(item.amount).replace('.', ',');
    return { qty, unit, unitPrice };
  };

  const updateItemCalc = (
    item: InvoiceLineItem,
    field: 'qty' | 'unit' | 'unitPrice',
    value: string
  ) => {
    const prev = getCalcValuesForItem(item);
    const next = { ...prev, [field]: value };
    setPositionCalcState((state) => ({ ...state, [item.id]: next }));
    const q = parseDecimalInput(next.qty);
    const p = parseSignedDecimalInput(next.unitPrice);
    const amt = Math.round(q * p * 100) / 100;
    updateEditableItem(item.id, {
      quantity_label: `${formatQtyTwoDecimals(q)} ${next.unit || 'Std'}`,
      unit_price_label: formatEuro(p),
      amount: amt
    });
  };

  // Eigene Vorlagen speichern & löschen
  const handleSaveCustomSnippet = (
    category: TemplateCategory,
    label: string,
    text: string,
    extra?: { unit?: string; unitPrice?: number }
  ) => {
    const next: SavedCustomSnippet[] = [
      {
        id: `snip-${Date.now()}`,
        category,
        label: label.trim() || text.slice(0, 28),
        text: text.trim(),
        unit: extra?.unit,
        unitPrice: extra?.unitPrice
      },
      ...savedSnippets
    ];
    setSavedSnippets(next);
    persistSavedSnippets(next);
  };

  const handleDeleteCustomSnippet = (id: string) => {
    const next = savedSnippets.filter((s) => s.id !== id);
    setSavedSnippets(next);
    persistSavedSnippets(next);
  };

  // Vorlagen-Sheet Bindings
  const getCurrentValueForSheet = (cat: TemplateCategory | null): string => {
    if (cat === 'subject') return customSubjectText;
    if (cat === 'intro') return customIntroText;
    if (cat === 'payment') return effectivePaymentTermsText;
    if (cat === 'closing') return customClosingText;
    if (cat === 'tax') return customTaxNoteText === 'KEINE' ? '' : customTaxNoteText;
    return '';
  };

  const handleSheetSelectText = (text: string) => {
    if (templateSheetCategory === 'subject') setCustomSubjectText(text);
    else if (templateSheetCategory === 'intro') {
      setCustomIntroText(replaceIntroSalutation(text, detectedSalutation.salutationLine));
    } else if (templateSheetCategory === 'payment') setCustomPaymentTermsText(text);
    else if (templateSheetCategory === 'closing') setCustomClosingText(text);
    else if (templateSheetCategory === 'tax') setCustomTaxNoteText(text);
  };

  const handleSheetInsertPlaceholder = (tag: string) => {
    if (templateSheetCategory === 'subject') {
      setCustomSubjectText((p) => `${p.trimEnd()} ${tag}`.trim());
    } else if (templateSheetCategory === 'intro') {
      setCustomIntroText((p) => `${p.trimEnd()} ${tag}`.trim());
    } else if (templateSheetCategory === 'closing') {
      setCustomClosingText((p) => `${p.trimEnd()} ${tag}`.trim());
    }
  };

  // Validierung & Speichern / Ausstellen
  const canIssue =
    Boolean(selectedCustomerId) &&
    draftLineItems.length > 0 &&
    (isAnyPauschalMode ? parsedPauschalAmount > 0 || customFreeItems.length > 0 : true);

  const handleCreateOrSaveInvoice = (openSendAfter = false) => {
    if (!selectedCustomerId || !canIssue) return;

    const resolvedSubject = resolvePlaceholders(customSubjectText.trim()) || undefined;
    const resolvedIntro = resolvePlaceholders(customIntroText.trim()) || undefined;
    const resolvedPayment = resolvePlaceholders(effectivePaymentTermsText.trim());
    const resolvedClosing = resolvePlaceholders(customClosingText.trim()) || undefined;

    if (isEditingExistingInvoice && existingInvoiceToEdit) {
      updateInvoice(existingInvoiceToEdit.id, {
        invoice_number: effectiveInvoiceNumber,
        customer_id: selectedCustomerId,
        customer_number: effectiveCustomerNumber,
        billing_customer_name: effectiveRecipientName,
        recipient_addition: customRecipientAddition.trim() || undefined,
        recipient_street: customRecipientStreet.trim(),
        recipient_zip: customRecipientZip.trim(),
        recipient_city: customRecipientCity.trim(),
        recipient_country: customRecipientCountry.trim() || 'Österreich',
        contact_person: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
        reference_text: customReferenceText.trim() || undefined,
        issue_date: issueDate,
        due_date: dueIso,
        service_period: effectiveServicePeriod,
        subject_text: resolvedSubject,
        intro_text: resolvedIntro,
        closing_text: resolvedClosing,
        tax_note_text: customTaxNoteText,
        footer_greeting_text: customFooterGreetingText.trim() || undefined,
        payment_terms_text: resolvedPayment,
        paid_in_cash: isPaidInCash,
        invoice_type: invoiceTypeMode,
        sammel_group_mode: isSammelMode ? sammelGroupMode : undefined,
        hide_sub_object_locations: hideSubObjectLocations || undefined,
        is_pauschal: isAnyPauschalMode,
        line_items: draftLineItems,
        total_amount: totalAmount
      });

      setSelectedInvoiceId(existingInvoiceToEdit.id);
      if (openSendAfter) {
        setActiveModal('RECHNUNG_VERSENDEN');
      } else {
        setActiveModal(null);
      }
      return;
    }

    const newInv = createInvoiceFromRecords(selectedCustomerId, selectedRecordIds, {
      customLineItems: draftLineItems,
      issueDate,
      dueDate: dueIso,
      dueDays,
      servicePeriod: effectiveServicePeriod,
      invoiceNumber: effectiveInvoiceNumber,
      customerNumber: effectiveCustomerNumber,
      paymentTermsText: resolvedPayment,
      subjectText: resolvedSubject,
      introText: resolvedIntro,
      closingText: resolvedClosing,
      taxNoteText: customTaxNoteText,
      footerGreetingText: customFooterGreetingText.trim() || undefined,
      invoiceType: invoiceTypeMode,
      sammelGroupMode: isSammelMode ? sammelGroupMode : undefined,
      hideSubObjectLocations,
      isPauschal: isAnyPauschalMode,
      replaceInvoiceIds: selectedMergeInvoiceIds,
      paidInCash: isPaidInCash,
      recipientName: effectiveRecipientName,
      recipientAddition: customRecipientAddition.trim() || undefined,
      recipientStreet: customRecipientStreet.trim(),
      recipientZip: customRecipientZip.trim(),
      recipientCity: customRecipientCity.trim(),
      recipientCountry: customRecipientCountry.trim() || 'Österreich',
      contactPerson: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
      referenceText: customReferenceText.trim() || undefined
    });

    setPreselectedWorkRecordIds([]);
    setSelectedInvoiceId(newInv.id);
    if (openSendAfter) {
      setActiveModal('RECHNUNG_VERSENDEN');
    } else {
      setActiveModal(null);
    }
  };

  const hasCustomerPreferenceDiff =
    Boolean(selectedCustomer) &&
    Boolean(selectedCustomer?.hide_sub_object_locations_on_invoice) !== hideSubObjectLocations;

  const hasManualLineItemEdits =
    Object.keys(lineItemOverrides).length > 0 || hiddenBaseItemIds.length > 0;

  const selectedHoursSum =
    Math.round(selectedRecords.reduce((s, r) => s + (r.hours || 0), 0) * 100) / 100;

  const headerTitle = isEditingExistingInvoice
    ? 'Rechnung bearbeiten'
    : isSammelMode
      ? 'Sammelabrechnung'
      : isMonatspauschale
        ? 'Monatspauschale'
        : isGesamtpauschale
          ? 'Gesamtpauschale'
          : 'Einzelabrechnung';

  const salutationOptions = detectedSalutation.lastName
    ? [
        {
          key: 'frau',
          label: `Frau ${detectedSalutation.lastName}`,
          line: detectedSalutation.frauLine
        },
        {
          key: 'herr',
          label: `Herr ${detectedSalutation.lastName}`,
          line: detectedSalutation.herrLine
        },
        ...(detectedSalutation.type !== 'company'
          ? [
              {
                key: 'fam',
                label: `Fam. ${detectedSalutation.lastName}`,
                line: detectedSalutation.familyLine
              }
            ]
          : []),
        { key: 'du', label: 'Per Du', line: detectedSalutation.duLine },
        { key: 'firma', label: 'Firma', line: detectedSalutation.companyLine }
      ]
    : [
        { key: 'firma', label: 'Damen & Herren', line: detectedSalutation.companyLine },
        { key: 'du', label: 'Guten Tag', line: detectedSalutation.duLine }
      ];

  const monthlySharePreview =
    billingMonths.length > 0
      ? Math.round((parsedPauschalAmount / billingMonths.length) * 100) / 100
      : parsedPauschalAmount;

  return (
    <div className="absolute inset-0 z-50 bg-black/45 backdrop-blur-2xs flex flex-col justify-end animate-fade-in">
      <div className="flex-1" onClick={() => setActiveModal(null)} />

      <div className="bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl max-h-[94%] flex flex-col animate-slide-up overflow-hidden">
        {/* KOMPAKTER HEADER + 3-SCHRITTE-TABS */}
        <div className="px-4 pt-3 pb-2.5 border-b border-slate-100 bg-white space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 leading-tight truncate">
                {headerTitle}
              </h2>
              <p className="text-xs text-slate-500 truncate tabular-nums">
                {effectiveInvoiceNumber} · {effectiveRecipientName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Schließen"
              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-full hover:bg-slate-100 transition-colors shrink-0"
            >
              <X size={20} />
            </button>
          </div>

          {/* 3-Tab Stepper */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-2xl">
            {(
              [
                { id: 'basis', label: '1. Basis' },
                { id: 'inhalt', label: `2. Positionen (${draftLineItems.length})` },
                { id: 'beleg', label: '3. Beleg' }
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`min-h-[40px] px-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#3138A0] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* SCROLLBARER INHALTSBEREICH */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-4 py-4 space-y-5 overscroll-contain text-xs text-slate-700"
        >
          {/* ======================== TAB 1: BASIS ======================== */}
          {activeTab === 'basis' && (
            <>
              {/* Empfänger */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-800 block">
                  Rechnungsempfänger (Hauptkunde)
                </label>
                <CustomerSelectField
                  customers={customers}
                  value={selectedCustomerId || ''}
                  onChange={(nextCustId) => applyRecipientSelection(nextCustId, true)}
                />
                {autoRedirectedFromCustomerName && (
                  <p className="text-[11px] text-[#3138A0] pt-0.5">
                    Sub-Auftrag „{autoRedirectedFromCustomerName}“ wird automatisch über Hauptkunde{' '}
                    <span className="font-semibold">{selectedCustomer?.name}</span> abgerechnet.
                  </p>
                )}
              </div>

              {/* 4 ABRECHNUNGSMODI */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-800 block">
                  Abrechnungsmodus
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      {
                        id: 'standard',
                        label: 'Einzelabrechnung',
                        sub: 'Jede Arbeit als Position'
                      },
                      {
                        id: 'sammel',
                        label: 'Sammelabrechnung',
                        sub: 'Tätigkeit, Monat od. Objekt'
                      },
                      {
                        id: 'pauschal',
                        label: 'Gesamtpauschale',
                        sub: '1 Position für alle Arbeiten'
                      },
                      {
                        id: 'monatspauschale',
                        label: 'Monatspauschale',
                        sub: 'Auf Monate verteilt'
                      }
                    ] as const
                  ).map((m) => {
                    const active = invoiceTypeMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSwitchInvoiceTypeMode(m.id)}
                        className={`min-h-[52px] px-3 py-2 rounded-xl border text-left transition-colors ${
                          active
                            ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="font-bold text-xs block leading-tight">{m.label}</span>
                        <span className="text-[10.5px] text-slate-500 block mt-0.5 truncate">
                          {m.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Sammelabrechnung: Zusammenfassung nach Tätigkeit, Monat oder Objekt */}
                {isSammelMode && (
                  <div className="pt-2 space-y-1.5 border-t border-slate-100">
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      Arbeitsaufzeichnungen zusammenfassen nach:
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'by_service', label: 'Tätigkeit', disabled: false },
                          { id: 'by_month', label: 'Monat', disabled: false },
                          {
                            id: 'by_object',
                            label: 'Objekt',
                            disabled: hideSubObjectLocations
                          }
                        ] as const
                      ).map((g) => {
                        const active = sammelGroupMode === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            disabled={g.disabled}
                            onClick={() => {
                              setSammelGroupMode(g.id);
                              if (!isEditingExistingInvoice) {
                                setLineItemOverrides({});
                                setHiddenBaseItemIds([]);
                                setOrderedItemIds([]);
                              }
                            }}
                            className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold transition-colors ${
                              g.disabled
                                ? 'bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed'
                                : active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {g.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Gesamtpauschale & Monatspauschale Eingabe */}
                {isAnyPauschalMode && (
                  <div className="pt-2 space-y-2.5 border-t border-slate-100">
                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-5">
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Gesamtbetrag (€)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={
                            pauschalAmountManuallyEdited
                              ? pauschalAmountStr
                              : computedSumFromBase > 0
                                ? computedSumFromBase.toFixed(2).replace('.', ',')
                                : pauschalAmountStr
                          }
                          onChange={(e) => {
                            setPauschalAmountManuallyEdited(true);
                            setPauschalAmountStr(e.target.value);
                            if (!isEditingExistingInvoice) {
                              setLineItemOverrides({});
                            }
                          }}
                          placeholder="z.B. 600,00"
                          className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-sm font-bold text-slate-900 tabular-nums"
                        />
                      </div>
                      <div className="col-span-7">
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Bezeichnung der Pauschale
                        </label>
                        <input
                          type="text"
                          value={pauschalDescription}
                          onChange={(e) => {
                            setPauschalDescription(e.target.value);
                            if (!isEditingExistingInvoice) {
                              setLineItemOverrides({});
                            }
                          }}
                          className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900"
                        />
                      </div>
                    </div>

                    {isMonatspauschale && (
                      <div className="px-3 py-2 bg-indigo-50/60 border border-indigo-100 rounded-xl flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 truncate">
                          Verteilung ({billingMonths.length}{' '}
                          {billingMonths.length === 1 ? 'Monat' : 'Monate'}):{' '}
                          <span className="font-semibold">
                            {billingMonths.map((m) => m.label.slice(0, 3)).join(', ')}
                          </span>
                        </span>
                        <span className="font-bold text-[#3138A0] shrink-0 tabular-nums">
                          je {formatEuro(monthlySharePreview)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* INDIVIDUELL EINSTELLBARER LEISTUNGSZEITRAUM */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Calendar size={14} className="text-[#3138A0]" />
                    <span>Leistungszeitraum</span>
                  </span>
                  <span className="text-[11px] font-semibold text-[#3138A0] truncate tabular-nums">
                    {effectiveServicePeriod}
                  </span>
                </div>

                {/* Schnellwahl */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPeriodStartIso('');
                      setPeriodEndIso('');
                      setCustomServicePeriod('');
                      setSelectedRecordIds(openRecordsForCustomer.map((w) => w.id));
                    }}
                    className={`min-h-[36px] px-2 rounded-xl border text-[11px] font-semibold transition-colors ${
                      !periodStartIso && !periodEndIso && !customServicePeriod.trim()
                        ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    Aus Arbeiten
                  </button>
                  <button
                    type="button"
                    onClick={() => selectRecordsByMonth(currentMonthPrefix, currentMonthLabel)}
                    className={`min-h-[36px] px-2 rounded-xl border text-[11px] font-semibold truncate transition-colors ${
                      customServicePeriod === currentMonthLabel
                        ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {currentMonthLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => selectRecordsByMonth(prevMonthPrefix, prevMonthLabel)}
                    className={`min-h-[36px] px-2 rounded-xl border text-[11px] font-semibold truncate transition-colors ${
                      customServicePeriod === prevMonthLabel
                        ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {prevMonthLabel}
                  </button>
                </div>

                {/* Individuell Von – Bis & Freitext */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10.5px] font-semibold text-slate-500 block mb-0.5">
                      Von Datum
                    </label>
                    <input
                      type="date"
                      value={periodStartIso}
                      onChange={(e) => applyPeriodDateRange(e.target.value, periodEndIso)}
                      className="w-full h-10 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="text-[10.5px] font-semibold text-slate-500 block mb-0.5">
                      Bis Datum
                    </label>
                    <input
                      type="date"
                      value={periodEndIso}
                      onChange={(e) => applyPeriodDateRange(periodStartIso, e.target.value)}
                      className="w-full h-10 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  value={customServicePeriod}
                  onChange={(e) => setCustomServicePeriod(e.target.value)}
                  placeholder={`Individueller Text (Standard: ${autoServicePeriod})`}
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs text-slate-900"
                />
              </div>

              {/* NEUTRALE HAUPTOBJEKT-OPTION (OHNE EINSATZORT / SUB-OBJEKT) */}
              <div
                className={`p-3.5 rounded-2xl border transition-colors ${
                  hideSubObjectLocations
                    ? 'bg-indigo-50/70 border-[#3138A0]/40'
                    : subObjectSummary.subCount > 0
                      ? 'bg-slate-50 border-slate-300'
                      : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <EyeOff
                      size={17}
                      className={`mt-0.5 shrink-0 ${
                        hideSubObjectLocations ? 'text-[#3138A0]' : 'text-slate-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 block text-xs">
                        Ohne Einsatzort — direkt auf Hauptkunde
                      </span>
                      <span className="text-[11px] text-slate-600 block mt-0.5 leading-snug">
                        {hideSubObjectLocations
                          ? 'Aktiv: Alle Sub-Aufträge & Nebenobjekte werden neutral ohne Ortsangabe auf den Hauptkunden geschrieben.'
                          : subObjectSummary.subCount > 0
                            ? `${subObjectSummary.subCount} Arbeiten von Sub-Objekten erkannt (${subObjectSummary.names.slice(0, 2).join(', ')}${subObjectSummary.names.length > 2 ? ' …' : ''}). Aktivieren, um Orte auszublenden.`
                            : 'Übernimmt alle offenen Arbeiten neutral auf das Hauptobjekt ohne Angabe des Einsatzorts.'}
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={hideSubObjectLocations}
                    onChange={(e) => handleToggleHideSubLocations(e.target.checked)}
                    className="w-5 h-5 mt-0.5 accent-[#3138A0] rounded-sm cursor-pointer shrink-0"
                  />
                </label>

                {hasCustomerPreferenceDiff && selectedCustomer && (
                  <div className="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 truncate">
                      Standard für {selectedCustomer.name} aktualisieren?
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveHidePreferenceOnCustomer}
                      className="min-h-[34px] px-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-[#3138A0] hover:bg-indigo-50 shrink-0"
                    >
                      Merken
                    </button>
                  </div>
                )}
              </div>

              {/* OFFENE ARBEITSAUFZEICHNUNGEN (Ursprüngliche Aufzeichnungen bleiben unverändert!) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-800">
                      Verknüpfte Arbeiten ({selectedRecords.length}/{openRecordsForCustomer.length})
                    </span>
                    {selectedHoursSum > 0 && (
                      <span className="text-[11px] text-slate-500 ml-1.5 tabular-nums">
                        · {formatQtyTwoDecimals(selectedHoursSum)} Std
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAllOpenRecords((p) => !p)}
                      className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-semibold transition-colors ${
                        showAllOpenRecords
                          ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      {showAllOpenRecords ? 'Nur Kunde' : 'Alle Kunden'}
                    </button>
                    {openRecordsForCustomer.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRecordIds(
                            selectedRecordIds.length === openRecordsForCustomer.length
                              ? []
                              : openRecordsForCustomer.map((w) => w.id)
                          )
                        }
                        className="min-h-[34px] px-2 text-[11px] font-semibold text-[#3138A0] hover:underline"
                      >
                        {selectedRecordIds.length === openRecordsForCustomer.length
                          ? 'Keine'
                          : 'Alle'}
                      </button>
                    )}
                  </div>
                </div>

                {openRecordsForCustomer.length === 0 ? (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-center space-y-1.5">
                    <p className="text-xs text-slate-500">
                      Keine offenen Arbeitsaufzeichnungen für diesen Kunden.
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Im Schritt <span className="font-semibold">2. Positionen</span> kannst du
                      Rechnungspositionen jederzeit frei eingeben oder anpassen.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                    {openRecordsForCustomer.map((rec) => {
                      const checked = selectedRecordIds.includes(rec.id);
                      const hasRate =
                        typeof rec.hourly_rate === 'number' && Number.isFinite(rec.hourly_rate);
                      const recAmount = hasRate
                        ? Math.round((rec.hours || 0) * (rec.hourly_rate as number) * 100) / 100
                        : rec.accounting_amount || 0;
                      const isSubCust =
                        !!selectedCustomerId && rec.customer_id !== selectedCustomerId;
                      const origCust = isSubCust
                        ? customers.find((c) => c.id === rec.customer_id)
                        : undefined;
                      const prop = rec.property_id
                        ? properties.find((p) => p.id === rec.property_id)
                        : undefined;
                      const originLabel =
                        origCust && prop && prop.name !== origCust.name
                          ? `${origCust.name} – ${prop.name}`
                          : prop?.name || origCust?.name || '';

                      return (
                        <label
                          key={rec.id}
                          className={`flex items-center gap-2.5 px-3 py-2.5 min-h-[54px] cursor-pointer transition-colors ${
                            checked ? 'bg-indigo-50/30' : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRecord(rec.id)}
                            className="w-5 h-5 accent-[#3138A0] rounded-sm cursor-pointer shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{rec.title}</p>
                            <p className="text-[11px] text-slate-500 truncate tabular-nums">
                              {formatDateDE(rec.work_date)} · {formatQtyTwoDecimals(rec.hours)} Std
                              · {formatEuro(recAmount)}
                            </p>
                            {originLabel && (
                              <p
                                className={`text-[10.5px] truncate mt-0.5 ${
                                  hideSubObjectLocations
                                    ? 'text-slate-400 line-through'
                                    : 'text-[#3138A0]'
                                }`}
                              >
                                Ort: {originLabel}
                                {hideSubObjectLocations ? ' (ausgeblendet)' : ''}
                              </p>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ======================== TAB 2: POSITIONEN & TEXTE ======================== */}
          {activeTab === 'inhalt' && (
            <>
              {/* POSITIONEN (Frei bearbeitbar vor Erstellung, Original-Arbeiten bleiben unangetastet) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900">
                      Rechnungspositionen ({orderedEditableItems.length})
                    </span>
                    <span className="text-[11px] text-slate-500 block">
                      Antippen zum freien Bearbeiten · Original-Arbeiten bleiben unverändert
                    </span>
                  </div>
                  {hasManualLineItemEdits && !isEditingExistingInvoice && (
                    <button
                      type="button"
                      onClick={() => {
                        setLineItemOverrides({});
                        setHiddenBaseItemIds([]);
                        setOrderedItemIds([]);
                      }}
                      className="text-[11px] font-semibold text-[#3138A0] flex items-center gap-1 hover:underline shrink-0"
                    >
                      <RotateCcw size={11} />
                      <span>Zurücksetzen</span>
                    </button>
                  )}
                </div>

                {orderedEditableItems.length === 0 ? (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-center text-slate-500">
                    Noch keine Positionen vorhanden. Tippe unten auf „+ Position“.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                    {orderedEditableItems.map((item, idx) => {
                      const isExpanded = expandedItemId === item.id;
                      const calc = getCalcValuesForItem(item);

                      return (
                        <div key={item.id}>
                          {/* Kompakte 1-Tipp-Zeile */}
                          <button
                            type="button"
                            onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                            className={`w-full min-h-[58px] px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                              isExpanded ? 'bg-indigo-50/40' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-slate-900 truncate">
                                {idx + 1}. {item.description}
                              </p>
                              <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                                {item.quantity_label} · {item.unit_price_label}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-bold text-slate-900 tabular-nums">
                                {formatEuro(item.amount)}
                              </span>
                              {isExpanded ? (
                                <ChevronUp size={16} className="text-slate-400" />
                              ) : (
                                <ChevronDown size={16} className="text-slate-400" />
                              )}
                            </div>
                          </button>

                          {/* Inline-Editor nur für die angetippte Position */}
                          {isExpanded && (
                            <div className="px-3 pb-3 pt-2.5 bg-slate-50 border-t border-slate-100 space-y-2.5">
                              <div>
                                <label className="text-[10.5px] font-semibold text-slate-600 block mb-1">
                                  Positionsbeschreibung
                                </label>
                                <textarea
                                  rows={2}
                                  value={item.description}
                                  onChange={(e) =>
                                    updateEditableItem(item.id, { description: e.target.value })
                                  }
                                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs text-slate-900 resize-none"
                                />
                              </div>

                              <div className="grid grid-cols-12 gap-2">
                                <div className="col-span-3">
                                  <label className="text-[10.5px] font-semibold text-slate-600 block mb-1">
                                    Menge
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={calc.qty}
                                    onChange={(e) => updateItemCalc(item, 'qty', e.target.value)}
                                    className="w-full h-10 px-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold tabular-nums"
                                  />
                                </div>
                                <div className="col-span-3">
                                  <label className="text-[10.5px] font-semibold text-slate-600 block mb-1">
                                    Einheit
                                  </label>
                                  <select
                                    value={calc.unit}
                                    onChange={(e) => updateItemCalc(item, 'unit', e.target.value)}
                                    className="w-full h-10 px-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                                  >
                                    {!UNIT_OPTIONS.includes(
                                      calc.unit as (typeof UNIT_OPTIONS)[number]
                                    ) && <option value={calc.unit}>{calc.unit}</option>}
                                    {UNIT_OPTIONS.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="col-span-3">
                                  <label className="text-[10.5px] font-semibold text-slate-600 block mb-1">
                                    Einzel €
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={calc.unitPrice}
                                    onChange={(e) =>
                                      updateItemCalc(item, 'unitPrice', e.target.value)
                                    }
                                    className="w-full h-10 px-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold tabular-nums"
                                  />
                                </div>
                                <div className="col-span-3">
                                  <label className="text-[10.5px] font-semibold text-slate-600 block mb-1">
                                    Summe €
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={item.amount.toFixed(2).replace('.', ',')}
                                    onChange={(e) =>
                                      updateEditableItem(item.id, {
                                        amount: parseSignedDecimalInput(e.target.value)
                                      })
                                    }
                                    className="w-full h-10 px-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-[#B4470B] tabular-nums"
                                  />
                                </div>
                              </div>

                              {/* Aktionsleiste für Position */}
                              <div className="flex items-center justify-between pt-1">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => moveItem(item.id, -1)}
                                    aria-label="Nach oben"
                                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-600 disabled:opacity-30"
                                  >
                                    <ArrowUp size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === orderedEditableItems.length - 1}
                                    onClick={() => moveItem(item.id, 1)}
                                    aria-label="Nach unten"
                                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-600 disabled:opacity-30"
                                  >
                                    <ArrowDown size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => duplicateItem(item)}
                                    aria-label="Duplizieren"
                                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-600"
                                  >
                                    <Copy size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveCustomSnippet(
                                        'position',
                                        item.description.slice(0, 28),
                                        item.description,
                                        {
                                          unit: calc.unit,
                                          unitPrice: parseDecimalInput(calc.unitPrice)
                                        }
                                      )
                                    }
                                    title="Als eigene Positions-Vorlage speichern"
                                    aria-label="Als Vorlage speichern"
                                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-white border border-slate-200 text-[#3138A0]"
                                  >
                                    <BookmarkPlus size={14} />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => deleteItem(item.id)}
                                  className="min-h-[38px] px-2.5 rounded-xl bg-white border border-red-200 text-red-600 font-semibold text-[11px] flex items-center gap-1"
                                >
                                  <Trash2 size={13} />
                                  <span>Entfernen</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* + Position & + Rabatt */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTemplateSheetCategory('position')}
                    className="min-h-[44px] px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[#3138A0] font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Plus size={15} />
                    <span>Position</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountOpen((p) => !p)}
                    className={`min-h-[44px] px-3 rounded-xl border font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      discountOpen
                        ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Percent size={14} />
                    <span>{discountOpen ? 'Rabatt aktiv' : 'Rabatt'}</span>
                  </button>
                </div>

                {/* Kompakte Rabatt-Zeile */}
                {discountOpen && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={discountLabelStr}
                        onChange={(e) => setDiscountLabelStr(e.target.value)}
                        placeholder="Bezeichnung"
                        className="flex-1 min-w-0 h-10 px-2.5 bg-white border border-slate-200 rounded-xl text-xs"
                      />
                      <div className="flex bg-white border border-slate-200 rounded-xl overflow-hidden shrink-0">
                        <button
                          type="button"
                          onClick={() => setDiscountMode('percent')}
                          className={`w-10 h-10 text-xs font-bold ${
                            discountMode === 'percent'
                              ? 'bg-[#3138A0] text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          %
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode('euro')}
                          className={`w-10 h-10 text-xs font-bold ${
                            discountMode === 'euro' ? 'bg-[#3138A0] text-white' : 'text-slate-600'
                          }`}
                        >
                          €
                        </button>
                      </div>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={discountMode === 'percent' ? discountPercentStr : discountEuroStr}
                        onChange={(e) =>
                          discountMode === 'percent'
                            ? setDiscountPercentStr(e.target.value)
                            : setDiscountEuroStr(e.target.value)
                        }
                        placeholder={discountMode === 'percent' ? '5' : '25,00'}
                        className="w-20 h-10 px-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-right tabular-nums shrink-0"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* ZAHLUNGSZIEL (kompakte 4-Wahl + Vorlagen-Sheet für Skonto/30T) */}
              <div className="pt-4 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-900">Zahlungsziel</label>
                  <button
                    type="button"
                    onClick={() => setTemplateSheetCategory('payment')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-[#3138A0] text-[11px] font-semibold flex items-center gap-1"
                  >
                    <BookOpen size={12} />
                    <span>Skonto / Vorlage</span>
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['14', '7', '0', 'cash'] as const).map((key) => {
                    const opt = PAYMENT_TERMS_TEMPLATES.find((p) => p.key === key)!;
                    const active = paymentChoice === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleSelectPaymentChoice(key)}
                        className={`min-h-[42px] px-1 rounded-xl border text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#3138A0] border-[#3138A0] text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  {resolvePlaceholders(effectivePaymentTermsText)}
                </p>
              </div>

              {/* TEXTBAUSTEINE (Betreff · Einleitung & Anrede · Schlusstext) */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <p className="text-xs font-bold text-slate-900">Rechnungstexte & Bausteine</p>

                {/* Betreff */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">Betreff</label>
                    <button
                      type="button"
                      onClick={() => setTemplateSheetCategory('subject')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-[#3138A0] text-[11px] font-semibold flex items-center gap-1"
                    >
                      <BookOpen size={12} />
                      <span>Vorlage</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={customSubjectText}
                    onChange={(e) => setCustomSubjectText(e.target.value)}
                    placeholder={
                      isSammelMode
                        ? `Sammelrechnung Nr. ${effectiveInvoiceNumber}`
                        : isAnyPauschalMode
                          ? `Pauschalrechnung Nr. ${effectiveInvoiceNumber}`
                          : `Rechnungs Nr. ${effectiveInvoiceNumber}`
                    }
                    className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900"
                  />
                </div>

                {/* Anrede & Einleitung */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Anrede & Einleitungstext
                    </label>
                    <button
                      type="button"
                      onClick={() => setTemplateSheetCategory('intro')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-[#3138A0] text-[11px] font-semibold flex items-center gap-1"
                    >
                      <BookOpen size={12} />
                      <span>Vorlage</span>
                    </button>
                  </div>

                  {/* 1-Zeilen-Anrede-Schnellwahl */}
                  <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                    {salutationOptions.map((opt) => {
                      const active = currentIntroFirstLine === opt.line;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setCustomIntroText((prev) => replaceIntroSalutation(prev, opt.line))
                          }
                          className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-[#3138A0] border-[#3138A0] text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    rows={3}
                    value={customIntroText}
                    onChange={(e) => setCustomIntroText(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900 leading-relaxed resize-y"
                  />
                </div>

                {/* Schlusstext */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Schlusstext (optional)
                    </label>
                    <button
                      type="button"
                      onClick={() => setTemplateSheetCategory('closing')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-[#3138A0] text-[11px] font-semibold flex items-center gap-1"
                    >
                      <BookOpen size={12} />
                      <span>Vorlage</span>
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={customClosingText}
                    onChange={(e) => setCustomClosingText(e.target.value)}
                    placeholder="Optionaler Abschluss- oder Überweisungshinweis…"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900 leading-relaxed resize-y"
                  />
                </div>
              </div>
            </>
          )}

          {/* ======================== TAB 3: BELEG & SPEZIALFÄLLE ======================== */}
          {activeTab === 'beleg' && (
            <>
              {isDuplicateInvoiceNumber && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2 text-amber-800 text-xs font-semibold">
                  <AlertTriangle size={16} className="shrink-0" />
                  <span>
                    Rechnungsnummer {effectiveInvoiceNumber} ist bereits vergeben. Bitte unter
                    „Spezialfälle & Kopfdaten“ anpassen.
                  </span>
                </div>
              )}

              {/* Echte A4-Belegvorschau sofort sichtbar */}
              <InvoicePaperPreview data={previewData} isDraft={!isEditingExistingInvoice} />

              {/* EIN aufklappbarer Bereich für alle Spezialfälle & Kopfdaten */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setSpecialOptionsOpen((p) => !p)}
                  className="w-full min-h-[54px] px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <SlidersHorizontal size={16} className="text-[#3138A0] shrink-0" />
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 text-xs">
                        Spezialfälle & Kopfdaten anpassen
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        Nr., Datum, Adresse, z.Hd., Referenz, Steuer (§6/§19), Gruß
                      </p>
                    </div>
                  </div>
                  {specialOptionsOpen ? (
                    <ChevronUp size={18} className="text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown size={18} className="text-slate-400 shrink-0" />
                  )}
                </button>

                {specialOptionsOpen && (
                  <div className="px-3.5 pb-4 pt-3 border-t border-slate-100 space-y-4">
                    {/* Rechnungs-Nr & Kunden-Nr */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Rechnungs-Nr.
                          </label>
                          {effectiveInvoiceNumber !== autoNextInvoice.formatted &&
                            !isEditingExistingInvoice && (
                              <button
                                type="button"
                                onClick={() => {
                                  setInvoiceNumberStr(autoNextInvoice.formatted);
                                  setInvoiceNumManuallyChanged(false);
                                }}
                                className="text-[10px] font-semibold text-[#3138A0] hover:underline"
                              >
                                Auto
                              </button>
                            )}
                        </div>
                        <div className="flex items-center h-11 bg-slate-50 border border-slate-200 rounded-xl overflow-hidden">
                          <button
                            type="button"
                            onClick={() => {
                              setInvoiceNumberStr(
                                stepInvoiceCodeString(
                                  effectiveInvoiceNumber,
                                  -1,
                                  issueDate.slice(0, 4)
                                )
                              );
                              setInvoiceNumManuallyChanged(true);
                            }}
                            aria-label="Nummer verringern"
                            className="w-9 h-full flex items-center justify-center text-slate-600 hover:bg-slate-200/70 border-r border-slate-200 shrink-0"
                          >
                            <Minus size={14} />
                          </button>
                          <input
                            type="text"
                            value={invoiceNumberStr}
                            onChange={(e) => {
                              setInvoiceNumberStr(e.target.value);
                              setInvoiceNumManuallyChanged(true);
                            }}
                            className="min-w-0 flex-1 h-full px-1 bg-transparent text-center font-bold text-xs text-slate-900 outline-hidden"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setInvoiceNumberStr(
                                stepInvoiceCodeString(
                                  effectiveInvoiceNumber,
                                  1,
                                  issueDate.slice(0, 4)
                                )
                              );
                              setInvoiceNumManuallyChanged(true);
                            }}
                            aria-label="Nummer erhöhen"
                            className="w-9 h-full flex items-center justify-center text-[#3138A0] hover:bg-indigo-50 border-l border-slate-200 shrink-0"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Kunden-Nr.
                        </label>
                        <div className="flex items-center h-11 bg-slate-50 border border-slate-200 rounded-xl overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setCustomerNumberStr(
                                stepCustomerCodeString(effectiveCustomerNumber, -1)
                              )
                            }
                            aria-label="Kundennummer verringern"
                            className="w-9 h-full flex items-center justify-center text-slate-600 hover:bg-slate-200/70 border-r border-slate-200 shrink-0"
                          >
                            <Minus size={14} />
                          </button>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={customerNumberStr}
                            onChange={(e) => setCustomerNumberStr(e.target.value)}
                            className="min-w-0 flex-1 h-full px-1 bg-transparent text-center font-bold text-xs text-slate-900 outline-hidden"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCustomerNumberStr(
                                stepCustomerCodeString(effectiveCustomerNumber, 1)
                              )
                            }
                            aria-label="Kundennummer erhöhen"
                            className="w-9 h-full flex items-center justify-center text-[#3138A0] hover:bg-indigo-50 border-l border-slate-200 shrink-0"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Rechnungsdatum & Fälligkeitsdatum */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Rechnungsdatum
                        </label>
                        <input
                          type="date"
                          value={issueDate}
                          onChange={(e) => handleIssueDateChange(e.target.value)}
                          className="w-full h-11 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Fällig am
                        </label>
                        <input
                          type="date"
                          value={dueIso}
                          onChange={(e) => setCustomDueDateIso(e.target.value)}
                          className="w-full h-11 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                    </div>

                    {/* Abweichende Empfängeradresse */}
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <span className="text-[11px] font-bold text-slate-800 block">
                        Empfängeradresse auf diesem Beleg
                      </span>
                      <input
                        type="text"
                        value={customRecipientName}
                        onChange={(e) => setCustomRecipientName(e.target.value)}
                        placeholder="Empfängername"
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                      <input
                        type="text"
                        value={customRecipientAddition}
                        onChange={(e) => setCustomRecipientAddition(e.target.value)}
                        placeholder="Zusatzzeile (z.B. z.Hd. Frau Muster / Hausverwaltung)"
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                      <input
                        type="text"
                        value={customRecipientStreet}
                        onChange={(e) => setCustomRecipientStreet(e.target.value)}
                        placeholder="Straße & Hausnummer"
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                      <div className="grid grid-cols-12 gap-2">
                        <input
                          type="text"
                          value={customRecipientZip}
                          onChange={(e) => setCustomRecipientZip(e.target.value)}
                          placeholder="PLZ"
                          className="col-span-3 h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                        />
                        <input
                          type="text"
                          value={customRecipientCity}
                          onChange={(e) => setCustomRecipientCity(e.target.value)}
                          placeholder="Ort"
                          className="col-span-5 h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                        />
                        <input
                          type="text"
                          value={customRecipientCountry}
                          onChange={(e) => setCustomRecipientCountry(e.target.value)}
                          placeholder="Land"
                          className="col-span-4 h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                        />
                      </div>
                    </div>

                    {/* Referenz / Bestell-Nr. & Ansprechpartner */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Referenz / Bestell-Nr.
                        </label>
                        <input
                          type="text"
                          value={customReferenceText}
                          onChange={(e) => setCustomReferenceText(e.target.value)}
                          placeholder="Optional"
                          className="w-full h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                          Ansprechpartner
                        </label>
                        <input
                          type="text"
                          value={customContactPerson}
                          onChange={(e) => setCustomContactPerson(e.target.value)}
                          className="w-full h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                        />
                      </div>
                    </div>

                    {/* Zahlungstext frei anpassbar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Zahlungsbedingung (Text)
                        </label>
                        <button
                          type="button"
                          onClick={() => setTemplateSheetCategory('payment')}
                          className="text-[11px] font-semibold text-[#3138A0] hover:underline"
                        >
                          Vorlage
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={customPaymentTermsText || activePaymentPreset.text}
                        onChange={(e) => setCustomPaymentTermsText(e.target.value)}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs resize-none"
                      />
                    </div>

                    {/* Steuerhinweis & Grußformel */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Steuerhinweis (§ 6 / § 19 UStG)
                        </label>
                        <button
                          type="button"
                          onClick={() => setTemplateSheetCategory('tax')}
                          className="text-[11px] font-semibold text-[#3138A0] hover:underline"
                        >
                          Vorlage
                        </button>
                      </div>
                      <input
                        type="text"
                        value={customTaxNoteText === 'KEINE' ? '' : customTaxNoteText}
                        onChange={(e) =>
                          setCustomTaxNoteText(e.target.value.trim() ? e.target.value : 'KEINE')
                        }
                        placeholder="Leer = Steuerhinweis ausblenden"
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Grußformel
                      </label>
                      <textarea
                        rows={2}
                        value={customFooterGreetingText}
                        onChange={(e) => setCustomFooterGreetingText(e.target.value)}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs resize-none"
                      />
                    </div>

                    {/* Bestehende Rechnungen dieses Kunden bündeln */}
                    {!isEditingExistingInvoice && mergeableInvoices.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <span className="text-[11px] font-bold text-slate-800 block">
                          Bestehende Rechnungen zusammenführen (optional)
                        </span>
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                          {mergeableInvoices.slice(0, 6).map((inv) => {
                            const checked = selectedMergeInvoiceIds.includes(inv.id);
                            return (
                              <label
                                key={inv.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedMergeInvoiceIds((prev) =>
                                        prev.includes(inv.id)
                                          ? prev.filter((x) => x !== inv.id)
                                          : [...prev, inv.id]
                                      )
                                    }
                                    className="w-4 h-4 accent-[#3138A0] shrink-0"
                                  />
                                  <span className="font-semibold text-slate-800 truncate">
                                    {inv.invoice_number} · {formatDateDE(inv.issue_date)}
                                  </span>
                                </div>
                                <span className="font-bold text-slate-700 tabular-nums shrink-0">
                                  {formatEuro(inv.total_amount)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* KOMPAKTER DAUMEN-FOOTER (Sticky Bottom Bar) */}
        <div className="px-4 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-base font-bold text-[#B4470B] leading-tight tabular-nums">
              {formatEuro(totalAmount)}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {draftLineItems.length} Pos. ·{' '}
              {isPaidInCash ? 'Bar bezahlt' : `Fällig ${formatDateDE(dueIso)}`}
            </p>
          </div>

          {activeTab === 'basis' && (
            <button
              type="button"
              onClick={() => switchTab('inhalt')}
              className="min-h-[44px] px-4 rounded-xl bg-[#3138A0] hover:bg-[#272d82] text-white font-semibold text-xs flex items-center gap-1.5 shrink-0 active:scale-[0.98] transition-all"
            >
              <span>Positionen prüfen</span>
              <ArrowRight size={15} />
            </button>
          )}

          {activeTab === 'inhalt' && (
            <button
              type="button"
              onClick={() => switchTab('beleg')}
              className="min-h-[44px] px-4 rounded-xl bg-[#3138A0] hover:bg-[#272d82] text-white font-semibold text-xs flex items-center gap-1.5 shrink-0 active:scale-[0.98] transition-all"
            >
              <span>Beleg prüfen</span>
              <ArrowRight size={15} />
            </button>
          )}

          {activeTab === 'beleg' && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!canIssue}
                onClick={() => handleCreateOrSaveInvoice(false)}
                className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-45 text-slate-800 font-semibold text-xs flex items-center gap-1 transition-colors"
              >
                <Check size={15} />
                <span>{isEditingExistingInvoice ? 'Speichern' : 'Ausstellen'}</span>
              </button>
              <button
                type="button"
                disabled={!canIssue}
                onClick={() => handleCreateOrSaveInvoice(true)}
                className="min-h-[44px] px-4 rounded-xl bg-[#3138A0] hover:bg-[#272d82] disabled:opacity-45 text-white font-semibold text-xs flex items-center gap-1.5 active:scale-[0.98] transition-all"
              >
                <Mail size={15} />
                <span>Senden</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* KOMPAKTES VORLAGEN-SHEET (TEXTE & POSITIONEN) */}
      <InvoiceTemplateSheet
        category={templateSheetCategory}
        currentValue={getCurrentValueForSheet(templateSheetCategory)}
        savedSnippets={savedSnippets}
        onClose={() => setTemplateSheetCategory(null)}
        onSelectText={handleSheetSelectText}
        onSelectPaymentChoice={handleSelectPaymentChoice}
        onSelectPosition={addNewFreePosition}
        onInsertPlaceholder={handleSheetInsertPlaceholder}
        onSaveCustomSnippet={
          templateSheetCategory
            ? (label, text) => handleSaveCustomSnippet(templateSheetCategory, label, text)
            : undefined
        }
        onDeleteCustomSnippet={handleDeleteCustomSnippet}
      />
    </div>
  );
};
