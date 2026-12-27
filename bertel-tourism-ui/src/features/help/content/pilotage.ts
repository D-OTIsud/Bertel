/** Rubrique « Tableau de bord et modules » — filtres partagés, onglet activité,
 *  modules Audits/Publications pas encore disponibles. Vérifié contre
 *  `DashboardPage.tsx`, `DashboardTabs`, `dashboard-filter-store`, `app/(main)/audits`,
 *  `app/(main)/publications`, `config/nav-items.ts`. */
import type { FaqEntry } from './types';

export const PILOTAGE_FAQ: FaqEntry[] = [
  {
    id: 'dashboard-comprendre',
    rubrique: 'pilotage',
    question: 'À quoi sert le Tableau de bord ?',
    keywords: ['dashboard', 'tableau de bord', 'indicateurs', 'scorecard', 'qualité', 'offre'],
    routes: ['/dashboard'],
    related: ['dashboard-filtrer', 'dashboard-activite'],
    answer: `Le **Tableau de bord** présente les fiches de votre réseau. En haut de la page, vous trouverez le nombre de fiches, leur remplissage moyen et le nombre de fiches classées ou labellisées.

Trois onglets permettent d’examiner ces données et l’activité de l’équipe.

- **Qualité de la base** montre la répartition des fiches par type, leur remplissage et leur taux d’actualisation.
- **Offre du territoire** présente la répartition par commune et les distinctions obtenues.
- **Activité équipe** présente les contributions et le suivi des demandes du CRM.

Ces vues aident à repérer les trous de contenu et les fiches à remettre à jour, sans ouvrir l'Explorer fiche par fiche.`,
  },
  {
    id: 'dashboard-filtrer',
    rubrique: 'pilotage',
    question: 'Puis-je filtrer le Tableau de bord comme dans Explorer ?',
    keywords: ['filtre', 'période', 'dashboard', 'périmètre', 'commune', 'type'],
    routes: ['/dashboard'],
    related: ['dashboard-comprendre', 'explorer-filtres'],
    answer: `Oui. Dans le **Tableau de bord**, utilisez les filtres pour choisir les types de fiches, les communes ou les catégories. Vous pouvez aussi limiter les résultats à une **période de mise à jour**.

Les filtres s’appliquent aux indicateurs et tableaux des fiches. Les courbes historiques restent globales. Seul le filtre **Avec prestataire uniquement** s’applique au suivi CRM et à l’activité de l’équipe.`,
  },
  {
    id: 'dashboard-activite',
    rubrique: 'pilotage',
    question: 'Que montre l’onglet « Activité équipe » du Tableau de bord ?',
    keywords: ['activité', 'équipe', 'contributeurs', 'demandes', 'crm'],
    routes: ['/dashboard'],
    related: ['dashboard-comprendre', 'moderer'],
    answer: `L'onglet **Activité équipe** montre le **rythme de saisie** et les **contributeurs** des douze dernières semaines, puis le suivi des **demandes CRM** : demandes ouvertes dans le temps, ancienneté et flux.`,
  },
  {
    id: 'modules-audits-publications',
    rubrique: 'pilotage',
    question: 'Les modules Audits et Publications sont-ils disponibles ?',
    keywords: ['audit', 'publication', 'export', 'indesign', 'disponible'],
    related: ['publier-fiche', 'listes-imprimer'],
    answer: `Pas encore. Il n'y a pas d'écran d'**audit terrain** ni de **publication éditoriale** (chemin de fer, export InDesign) aujourd'hui.

Pour publier une fiche, utilisez la rubrique **Publication** de l'éditeur ; pour imprimer des sélections, le module **Listes**.`,
  },
];
