import { useRef, useState } from 'react';
import { ConfirmDialog, Disclosure, Fs } from '../primitives';
import type { SectionProps } from './section-types';
import type {
  ObjectWorkspaceDiscountItem,
  ObjectWorkspacePriceItem,
} from '../../../services/object-workspace-parser';
import { DiscountList, PriceList } from './PricingLinesEditor';
import { PaymentChips } from './commercial-controls';
import { PricingLineEditModal } from '../widgets/PricingLineEditModal';
import { DiscountEditModal } from '../widgets/DiscountEditModal';
import { createPricingDraft } from './pricing-row';
import { createDiscountRow } from './discount-row';
import { GroupPolicyButton, PetPolicyInline } from './capacity-controls';

/**
 * §13 Tarifs & extras — modal-driven (parallel to §14 openings / §08 classifications).
 * Two compact lists (tariff lines + discounts) are read-only presenters; all add/edit
 * happens in PricingLineEditModal / DiscountEditModal, which own the per-row detail
 * (type, public, amount range, unit, season, validity, age brackets, conditions). The
 * old "Politique & règles" block (acompte / délai annulation / TVA) was removed: it wrote
 * those values onto price[0]'s conditions/valid_from/source columns — a write-trap that
 * errored the whole save the moment a non-date string reached the valid_from date column.
 * Booking policy needs its own model (decision log §84). PaymentChips is the §83 payment
 * block (object_payment_method) the PO relocated into §13.
 */
export function SectionPricing({ editor, permissions, archetype, folded, typeCode }: SectionProps) {
  const isItinerary = archetype === 'ITI';
  const pricing = editor.draft.pricing;
  const [addingPrice, setAddingPrice] = useState(false);
  const [editingPriceIndex, setEditingPriceIndex] = useState<number | null>(null);
  const [addingDiscount, setAddingDiscount] = useState(false);
  const [editingDiscountIndex, setEditingDiscountIndex] = useState<number | null>(null);
  const [deletion, setDeletion] = useState<
    { kind: 'price'; target: ObjectWorkspacePriceItem; message: string }
    | { kind: 'discount'; target: ObjectWorkspaceDiscountItem; message: string } | null
  >(null);
  const pendingDeletion = useRef<typeof deletion>(null);
  const latestPricing = useRef(pricing);
  latestPricing.current = pricing;

  function requestDeletion(next: NonNullable<typeof deletion>) { pendingDeletion.current = next; setDeletion(next); }
  function cancelDeletion() { pendingDeletion.current = null; setDeletion(null); }
  function confirmDeletion() {
    const pending = pendingDeletion.current;
    cancelDeletion();
    if (!pending) return;
    const current = latestPricing.current;
    if (pending.kind === 'price') {
      const index = current.prices.findIndex((row) => pending.target.recordId ? row.recordId === pending.target.recordId : row === pending.target);
      if (index !== -1) editor.replaceModule('pricing', { ...current, prices: current.prices.filter((_, rowIndex) => rowIndex !== index) });
    } else {
      const index = current.discounts.findIndex((row) => pending.target.recordId ? row.recordId === pending.target.recordId : row === pending.target);
      if (index !== -1) editor.replaceModule('pricing', { ...current, discounts: current.discounts.filter((_, rowIndex) => rowIndex !== index) });
    }
  }

  function replacePrices(next: ObjectWorkspacePriceItem[]) {
    editor.replaceModule('pricing', { ...pricing, prices: next });
  }
  function replaceDiscounts(next: ObjectWorkspaceDiscountItem[]) {
    editor.replaceModule('pricing', { ...pricing, discounts: next });
  }

  function deletePrice(index: number) {
    const target = pricing.prices[index];
    if (!target) return;
    const label = target.kindLabel || `la ligne ${index + 1}`;
    requestDeletion({ kind: 'price', target, message: `Supprimer ${label} ?` });
  }
  function deleteDiscount(index: number) {
    const target = pricing.discounts[index];
    if (!target) return;
    const label = target.conditions || `la remise ${index + 1}`;
    requestDeletion({ kind: 'discount', target, message: `Supprimer « ${label} » ?` });
  }

  const prices = <>
      <PriceList pricing={pricing} onAdd={() => setAddingPrice(true)} onEdit={setEditingPriceIndex} onDelete={deletePrice} />
      <PaymentChips characteristics={editor.draft.characteristics} onChange={(next) => editor.replaceModule('characteristics', next)} />
      <div className="chip-group__label" style={{ marginTop: 16 }}>Remises &amp; réductions</div>
      <DiscountList discounts={pricing.discounts} onAdd={() => setAddingDiscount(true)} onEdit={setEditingDiscountIndex} onDelete={deleteDiscount} />
    </>;
  return (
    <Fs
      num="13"
      title={isItinerary ? 'Accès & conditions' : 'Tarifs, paiement & extras'}
      sub={isItinerary ? 'Animaux, groupes et éventuels droits d’accès au parcours' : 'Tarifs, options, paiement, saisons, publics et conditions'}
      folded={folded}
      pill={typeCode === 'PNA' && pricing.prices.length === 0 && pricing.discounts.length === 0
        ? undefined
        : { tone: 'ok', label: `${pricing.prices.length} ligne(s) · ${pricing.discounts.length} remise(s)` }}
    >
      {isItinerary ? <>
        <fieldset className="iti-embedded-fields" disabled={!permissions.capacityPolicies.canDirectWrite && !permissions.capacityPolicies.canPrepareProposal}>
          <PetPolicyInline capacity={editor.draft.capacityPolicies} onChange={(next) => editor.replaceModule('capacityPolicies', next)} />
          <GroupPolicyButton capacity={editor.draft.capacityPolicies} onChange={(next) => editor.replaceModule('capacityPolicies', next)} />
        </fieldset>
        <Disclosure title="Droits d’accès & tarifs éventuels" summary={`${pricing.prices.length} tarif(s)`} defaultOpen={pricing.prices.length > 0 || pricing.discounts.length > 0}>{prices}</Disclosure>
      </> : prices}

      <ConfirmDialog open={deletion !== null} title="Confirmer la suppression" message={deletion?.message ?? ''}
        confirmLabel="Supprimer" tone="danger" onCancel={cancelDeletion} onConfirm={confirmDeletion} />

      {addingPrice && (
        <PricingLineEditModal
          open
          mode="add"
          pricing={pricing}
          draft={createPricingDraft(pricing)}
          onClose={() => setAddingPrice(false)}
          onSave={(price) => {
            replacePrices([...pricing.prices, price]);
            setAddingPrice(false);
          }}
        />
      )}
      {editingPriceIndex !== null && pricing.prices[editingPriceIndex] && (
        <PricingLineEditModal
          open
          mode="edit"
          pricing={pricing}
          draft={pricing.prices[editingPriceIndex]}
          onClose={() => setEditingPriceIndex(null)}
          onSave={(price) => {
            replacePrices(pricing.prices.map((row, rowIndex) => (rowIndex === editingPriceIndex ? price : row)));
            setEditingPriceIndex(null);
          }}
        />
      )}

      {addingDiscount && (
        <DiscountEditModal
          open
          mode="add"
          draft={createDiscountRow()}
          onClose={() => setAddingDiscount(false)}
          onSave={(discount) => {
            replaceDiscounts([...pricing.discounts, discount]);
            setAddingDiscount(false);
          }}
        />
      )}
      {editingDiscountIndex !== null && pricing.discounts[editingDiscountIndex] && (
        <DiscountEditModal
          open
          mode="edit"
          draft={pricing.discounts[editingDiscountIndex]}
          onClose={() => setEditingDiscountIndex(null)}
          onSave={(discount) => {
            replaceDiscounts(pricing.discounts.map((row, rowIndex) => (rowIndex === editingDiscountIndex ? discount : row)));
            setEditingDiscountIndex(null);
          }}
        />
      )}
    </Fs>
  );
}
