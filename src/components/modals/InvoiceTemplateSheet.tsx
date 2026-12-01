import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Plus,
  Trash2,
  X
} from 'lucide-react';
import {
  CLOSING_TEMPLATES,
  INTRO_TEMPLATES,
  PAYMENT_TERMS_TEMPLATES,
  PLACEHOLDER_HELPERS,
  POSITION_CATALOG,
  PaymentTermsChoice,
  PositionCatalogItem,
  SUBJECT_TEMPLATES,
  SavedCustomSnippet,
  TAX_NOTE_TEMPLATES,
  TemplateCategory
} from '../../utils/invoiceTemplates.ts';
import { formatEuro } from '../../utils/invoicePdf.ts';

interface InvoiceTemplateSheetProps {
  category: TemplateCategory | null;
  currentValue?: string;
  savedSnippets: SavedCustomSnippet[];
  onClose: () => void;
  onSelectText?: (text: string) => void;
  onSelectPaymentChoice?: (choice: PaymentTermsChoice) => void;
  onSelectPosition?: (pos: {
    description: string;
    unit: string;
    unitPrice: number;
  }) => void;
  onInsertPlaceholder?: (tag: string) => void;
  onSaveCustomSnippet?: (label: string, text: string) => void;
  onDeleteCustomSnippet: (id: string) => void;
}

const SHEET_TITLES: Record<TemplateCategory, string> = {
  subject: 'Betreff-Vorlage wählen',
  intro: 'Einleitungstext wählen',
  payment: 'Zahlungsbedingung wählen',
  closing: 'Schlusstext wählen',
  tax: 'Steuerhinweis wählen',
  position: 'Position aus Katalog einfügen'
};

export const InvoiceTemplateSheet: React.FC<InvoiceTemplateSheetProps> = ({
  category,
  currentValue = '',
  savedSnippets,
  onClose,
  onSelectText,
  onSelectPaymentChoice,
  onSelectPosition,
  onInsertPlaceholder,
  onSaveCustomSnippet,
  onDeleteCustomSnippet
}) => {
  const [savingOpen, setSavingOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');

  if (!category) return null;

  const customForCategory = savedSnippets.filter((s) => s.category === category);
  const supportsPlaceholders =
    category === 'subject' || category === 'intro' || category === 'closing';

  const handleSaveCurrent = () => {
    const trimmedText = currentValue.trim();
    if (!trimmedText || !onSaveCustomSnippet) return;
    const label = newLabel.trim() || trimmedText.slice(0, 28);
    onSaveCustomSnippet(label, trimmedText);
    setNewLabel('');
    setSavingOpen(false);
  };

  return (
    <div className="absolute inset-0 z-[60] bg-black/45 backdrop-blur-2xs flex flex-col justify-end animate-fade-in">
      <div className="flex-1" onClick={onClose} />

      <div className="bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl max-h-[82%] flex flex-col animate-slide-up">
        {/* Grab Handle */}
        <div className="pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-200" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 pb-3 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">{SHEET_TITLES[category]}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Vorlagen schließen"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 overscroll-contain text-xs">
          {/* Aktuellen Text als Vorlage speichern */}
          {category !== 'position' && currentValue.trim() && onSaveCustomSnippet && (
            <div>
              {!savingOpen ? (
                <button
                  type="button"
                  onClick={() => setSavingOpen(true)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 text-[#3138A0] font-semibold flex items-center justify-center gap-1.5 hover:bg-indigo-50 transition-colors"
                >
                  <BookmarkPlus size={15} />
                  <span>Aktuellen Text als eigene Vorlage speichern</span>
                </button>
              ) : (
                <div className="p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-2">
                  <label className="text-[11px] font-semibold text-slate-700 block">
                    Name für deine Vorlage
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="z.B. Stammkunde monatlich"
                      autoFocus
                      className="flex-1 min-w-0 h-10 px-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 focus:border-[#3138A0] outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCurrent}
                      className="h-10 px-3.5 rounded-xl bg-[#3138A0] text-white font-semibold shrink-0 flex items-center gap-1"
                    >
                      <Check size={14} />
                      <span>Speichern</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Eigene gespeicherte Vorlagen */}
          {customForCategory.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">Eigene Vorlagen</p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                {customForCategory.map((snip) => (
                  <div
                    key={snip.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (category === 'position' && onSelectPosition) {
                          onSelectPosition({
                            description: snip.text,
                            unit: snip.unit || 'Std',
                            unitPrice: snip.unitPrice ?? 45
                          });
                        } else if (onSelectText) {
                          onSelectText(snip.text);
                        }
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left py-0.5"
                    >
                      <p className="font-semibold text-slate-900 truncate">{snip.label}</p>
                      <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                        {snip.text}
                        {category === 'position' && snip.unitPrice !== undefined
                          ? ` · ${formatEuro(snip.unitPrice)} / ${snip.unit || 'Std'}`
                          : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomSnippet(snip.id)}
                      aria-label="Vorlage löschen"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Positions-Katalog */}
          {category === 'position' && onSelectPosition && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">Grünraum-Standardleistungen</p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                {POSITION_CATALOG.map((item: PositionCatalogItem) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      onSelectPosition({
                        description: item.description,
                        unit: item.unit,
                        unitPrice: item.unitPrice
                      });
                      onClose();
                    }}
                    className="w-full min-h-[54px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{item.label}</p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{item.description}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-[#3138A0] tabular-nums">
                        {formatEuro(item.unitPrice)}
                      </p>
                      <p className="text-[10px] text-slate-400">je {item.unit}</p>
                    </div>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  onSelectPosition({ description: '', unit: 'Std', unitPrice: 45 });
                  onClose();
                }}
                className="w-full min-h-[44px] mt-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold flex items-center justify-center gap-1.5"
              >
                <Plus size={15} />
                <span>Leere freie Position anlegen</span>
              </button>
            </div>
          )}

          {/* Zahlungsbedingungen */}
          {category === 'payment' && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">Standard-Zahlungsbedingungen</p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                {PAYMENT_TERMS_TEMPLATES.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      if (onSelectPaymentChoice) {
                        onSelectPaymentChoice(opt.key);
                      } else if (onSelectText) {
                        onSelectText(opt.text);
                      }
                      onClose();
                    }}
                    className="w-full min-h-[52px] px-3 py-2.5 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors"
                  >
                    <p className="font-semibold text-slate-900">{opt.label}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{opt.text}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Standard-Textbausteine für Betreff, Einleitung, Schlusstext, Steuer */}
          {(category === 'subject' ||
            category === 'intro' ||
            category === 'closing' ||
            category === 'tax') && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">Fertige Textbausteine</p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                {(category === 'subject'
                  ? SUBJECT_TEMPLATES
                  : category === 'intro'
                    ? INTRO_TEMPLATES
                    : category === 'closing'
                      ? CLOSING_TEMPLATES
                      : TAX_NOTE_TEMPLATES
                ).map((tpl) => (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() => {
                      if (onSelectText) onSelectText(tpl.text);
                      onClose();
                    }}
                    className="w-full min-h-[52px] px-3 py-2.5 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors"
                  >
                    <p className="font-semibold text-slate-900">{tpl.label}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                      {tpl.subtitle || (tpl.text === '' ? 'Feld leeren (kein Zusatztext)' : tpl.text)}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Platzhalter-Einfüger (dezent ganz unten im Sheet, nie im Hauptformular im Weg) */}
          {supportsPlaceholders && onInsertPlaceholder && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">
                Platzhalter anhängen (wird automatisch ersetzt)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {PLACEHOLDER_HELPERS.map((ph) => (
                  <button
                    key={ph.tag}
                    type="button"
                    onClick={() => {
                      onInsertPlaceholder(ph.tag);
                      onClose();
                    }}
                    className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-[#3138A0] font-medium text-[11px] transition-colors"
                  >
                    + {ph.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
