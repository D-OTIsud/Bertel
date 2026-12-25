import { stripDiacritics } from '../../../lib/text-fold';
import { useId, useState } from 'react';
import { INVALID_GPS_PAIR_MESSAGE, parseMainGpsPair } from '../../../lib/location-gps';
import { useLocationReferenceOptionsQuery } from '../../../hooks/useExplorerQueries';
import { Fs, Field, Input, ReferenceSelect } from '../primitives';
import { hasPublicationCommune } from '../editor-validation';
import { MarkdownEditorLazy } from '../../../components/markdown/MarkdownEditorLazy';
import type { SectionProps } from './section-types';
import type { ObjectWorkspaceLocationForm } from '../../../services/object-workspace-parser';
import { geocodeAddress, type GeocodeHit } from '../widgets/geocode-address';
import { AddressBanCombobox } from '../widgets/AddressBanCombobox';
import { LocationFormattedInput } from '../widgets/LocationFormattedInput';
import { LocationPinMap } from '../widgets/LocationPinMap';
import { LocationReferenceCombobox } from '../widgets/LocationReferenceCombobox';
import { PendingFieldControl } from '../widgets/PendingFieldControl';
import { dismissPendingFieldChange, findPendingFieldChange } from '../widgets/pending-field-change';

/** Diacritic-insensitive fold for snapping a legacy free-text city to its ref_commune option. */
function foldCommuneLabel(value: string): string {
  return stripDiacritics(value).toLowerCase().trim();
}

/** Section 02 — address, commune, GPS. object_zone (multi-commune) is edited on itinerary sections, not here. */
export function SectionLocation({ editor, typeCode, archetype, folded }: SectionProps) {
  const isItinerary = archetype === 'ITI';
  const location = editor.draft.location;
  const main = location.main;
  const noStreetAddress = main.noStreetAddress === true;
  const addressModeHintId = useId();
  const [showGpsError, setShowGpsError] = useState(false);
  // Commune is a strict ref_commune select when the catalog is loaded (§41 seed);
  // legacy rows carry only a free-text city, so snap it to its option by folded label.
  const communeOptions = (location.zoneOptions ?? []).map((zone) => ({
    id: zone.code,
    code: zone.code,
    label: zone.label,
    disabled: zone.disabled,
  }));
  const communeCode = main.codeInsee
    || (communeOptions.find((option) => foldCommuneLabel(option.label) === foldCommuneLabel(main.city))?.code ?? '');
  const [approvingLieuDit, setApprovingLieuDit] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeMessage, setGeocodeMessage] = useState<string | null>(null);
  const pendingLieuDit = findPendingFieldChange(editor.draft.publication.moderation.items, 'lieuDit');
  const { data: locationReferences } = useLocationReferenceOptionsQuery();
  const lieuDitOptions = locationReferences?.lieuDits ?? [];
  const gps = parseMainGpsPair(main.latitude, main.longitude);
  const hasCoords = gps.status === 'valid';
  // La pastille décrit le seul point GPS : « Géocodé » vert laissait croire la section
  // complète alors que la commune (obligatoire) pouvait manquer. Ton neutre tant que
  // la commune bloque ; l'erreur de commune reste portée par le champ et le diagnostic.
  const communeMissing = !hasPublicationCommune(main);
  const gpsLabel = hasCoords ? 'Coordonnées GPS présentes' : gps.status === 'invalid' ? 'GPS à vérifier' : 'GPS manquant';
  const gpsTone: 'ok' | 'warn' | 'neutral' = hasCoords ? (communeMissing ? 'neutral' : 'ok') : 'warn';

  function patch(next: Partial<ObjectWorkspaceLocationForm>) {
    editor.replaceModule('location', { ...location, main: { ...main, ...next } });
  }

  // Below this BAN confidence, the matched street can be plain wrong — never write it silently.
  const BAN_CONFIDENT_SCORE = 0.6;

  /**
   * Apply a BAN hit: standardized address + commune (ref_commune label wins) + GPS.
   * The commune is only written inside the admin-defined `ref_commune` scope —
   * a BAN address whose citycode is not in the (loaded) catalog keeps the current
   * commune untouched and says so, instead of silently bypassing the scope.
   */
  function applyBanHit(hit: GeocodeHit) {
    const commune = communeOptions.find((option) => option.code === hit.citycode);
    const inScope = communeOptions.length === 0 || Boolean(commune);
    patch({
      address1: hit.name || main.address1,
      postcode: hit.postcode || main.postcode,
      ...(inScope
        ? {
            city: commune?.label ?? (hit.city || main.city),
            codeInsee: hit.citycode || main.codeInsee,
          }
        : {}),
      latitude: hit.latitude,
      longitude: hit.longitude,
    });
    if (!inScope) {
      setGeocodeMessage(
        `La commune « ${hit.city} » est hors du périmètre configuré — sélectionnez une commune dans la liste.`,
      );
    }
    return inScope;
  }

  // Address → standardized address + GPS via the BAN; the draggable pin stays the manual fallback.
  async function handleGeocode() {
    setGeocoding(true);
    setGeocodeMessage(null);
    try {
      const hit = await geocodeAddress({
        address1: main.address1,
        postcode: main.postcode,
        city: main.city,
      });
      if (!hit) {
        setGeocodeMessage('Adresse introuvable — placez le repère sur la carte.');
        return;
      }
      if (hit.score < BAN_CONFIDENT_SCORE) {
        setGeocodeMessage(
          `Correspondance incertaine : « ${hit.label} » — vérifiez l'adresse ou placez le repère sur la carte.`,
        );
        return;
      }
      const communeApplied = applyBanHit(hit);
      if (communeApplied) {
        setGeocodeMessage(`Adresse standardisée : ${hit.label}`);
      }
    } catch {
      setGeocodeMessage('Géocodage indisponible — réessayez plus tard.');
    } finally {
      setGeocoding(false);
    }
  }

  function approveLieuDit() {
    if (!pendingLieuDit) {
      return;
    }
    setApprovingLieuDit(true);
    try {
      patch({ lieuDit: pendingLieuDit.afterValue || main.lieuDit });
      dismissPendingFieldChange(editor, pendingLieuDit);
    } finally {
      setApprovingLieuDit(false);
    }
  }

  return (
    <Fs
      num="02"
      title={isItinerary ? 'Départ & accès' : 'Localisation'}
      sub={isItinerary ? 'Localisation du point de départ et indications pour le rejoindre' : 'Adresse postale, commune, lieu-dit, coordonnées GPS'}
      folded={folded}
      pill={{ tone: gpsTone, label: gpsLabel }}
    >
      <div className="location-address-mode">
        <label>
          <input
            type="checkbox"
            name="no-street-address"
            checked={noStreetAddress}
            disabled={geocoding || Boolean(location.locationStateUnavailableReason)}
            aria-describedby={addressModeHintId}
            onChange={(event) => {
              setGeocodeMessage(null);
              patch({ noStreetAddress: event.currentTarget.checked });
            }}
          />
          Ce lieu n’a pas d’adresse postale
        </label>
        <p id={addressModeHintId}>
          {location.locationStateUnavailableReason
            ?? 'Indiquez la commune et placez le repère sur la carte.'}
        </p>
        {noStreetAddress && main.address1.trim() && (
          <p role="status">
            Adresse conservée : {main.address1}. Décochez cette option pour la corriger si nécessaire.
          </p>
        )}
      </div>

      {!noStreetAddress && (
        <div className="grid-2" style={{ marginBottom: 12 }}>
          <Field label={isItinerary ? 'Adresse du départ, si disponible' : 'Adresse'} required={!isItinerary} hint="Tapez pour obtenir les suggestions de la Base Adresse Nationale">
            <AddressBanCombobox
              value={main.address1}
              onChange={(v) => patch({ address1: v })}
              onSelect={applyBanHit}
              aria-label="Adresse"
            />
          </Field>
          <Field label="Complément d'adresse">
            <LocationFormattedInput
              value={main.address2}
              onChange={(v) => patch({ address2: v })}
              placeholder={isItinerary ? 'Parking, entrée du sentier…' : 'Appartement n° 3…'}
            />
          </Field>
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 12 }}>
        <Field label="Code postal" required={!isItinerary && !noStreetAddress}>
          <Input value={main.postcode} onChange={(v) => patch({ postcode: v })} mono />
        </Field>
        <div data-correction-field="commune">
          <Field label="Commune" required error={communeMissing ? 'À compléter avant publication.' : undefined}>
            {communeOptions.length > 0 ? (
              <ReferenceSelect
                value={communeCode}
                options={communeOptions}
                placeholder="Choisir une commune…"
                aria-label="Commune"
                onChange={(code, option) => patch({ codeInsee: code, city: option?.label ?? main.city })}
              />
            ) : (
              <Input value={main.city} onChange={(v) => patch({ city: v })} aria-label="Commune" />
            )}
          </Field>
        </div>
      </div>

      {/* Plan d'accès — object_location.direction (moved from §04, where it wrongly
          wrote the accessibility column description_adapted; see review 2026-06-11). */}
      <Field
        label="Descriptif du plan d'accès"
        hint="Itinéraire textuel pour trouver le lieu ; complète les coordonnées GPS"
      >
        <MarkdownEditorLazy
          value={main.direction}
          onChange={(md) => patch({ direction: md })}
          ariaLabel="Descriptif du plan d'accès"
          variant="block"
        />
      </Field>

      <div className="map-shell-block">
        <div className="map-shell">
          <div className="map-shell__side" data-moderation-location>
            <Field
              label="Lieu-dit"
              hint="Corpus ou nouveau (majuscule en tête de mot)."
            >
              {pendingLieuDit?.status === 'pending' ? (
                <PendingFieldControl
                  value={main.lieuDit}
                  onChange={(v) => patch({ lieuDit: v })}
                  pending={pendingLieuDit}
                  onApprove={approveLieuDit}
                  approving={approvingLieuDit}
                  placeholder="Bras-Long"
                />
              ) : (
                <LocationReferenceCombobox
                  value={main.lieuDit}
                  options={lieuDitOptions}
                  onChange={(v) => patch({ lieuDit: v })}
                  placeholder="Bras-Long"
                  aria-label="Lieu-dit"
                />
              )}
            </Field>
            <div className="map-shell__gps">
              <div className="field__label map-shell__gps-head">
                <span>
                  Coordonnées GPS
                  {!location.legacyMissingGpsAllowed && <span className="req"> *</span>}
                </span>
                {!noStreetAddress && (
                  <button
                    type="button"
                    className="pill-mini"
                    disabled={!main.address1.trim() || geocoding}
                    onClick={() => void handleGeocode()}
                  >
                    {geocoding ? 'Géocodage…' : "Géocoder l'adresse"}
                  </button>
                )}
              </div>
              <div
                className="map-shell__coords"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setShowGpsError(true);
                }}
              >
                <Field label="Latitude" error={showGpsError && gps.status === 'invalid' ? INVALID_GPS_PAIR_MESSAGE : undefined}>
                  <Input value={main.latitude} onChange={(v) => patch({ latitude: v })} mono />
                </Field>
                <Field label="Longitude">
                  <Input value={main.longitude} onChange={(v) => patch({ longitude: v })} mono />
                </Field>
              </div>
              {geocodeMessage && (
                <p className="map-shell__geocode-note" role="status">{geocodeMessage}</p>
              )}
            </div>
          </div>
          <LocationPinMap
            latitude={main.latitude}
            longitude={main.longitude}
            typeCode={typeCode}
            onCoordsChange={(nextLat, nextLng) => patch({ latitude: nextLat, longitude: nextLng })}
          />
        </div>
      </div>
    </Fs>
  );
}
