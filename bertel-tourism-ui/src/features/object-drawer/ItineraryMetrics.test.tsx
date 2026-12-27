import { render, screen, within } from '@testing-library/react';
import { ItineraryMetrics } from './ItineraryMetrics';
import { parseItinerarySummary, type ItinerarySummary } from './utils';

const itinerary: ItinerarySummary = {
  distanceKm: '12,5', durationHours: '4', difficulty: 'Difficile', elevationGain: '850', isLoop: true,
  track: '', trackFormat: '', practices: [], info: [], sectionsCount: 0, stagesCount: 9,
  profiles: [], profilesCount: 0, trackGeojson: null,
};

describe('ItineraryMetrics', () => {
  // Audit 3.4 : chaque chiffre porte son nom à l'écran, sans infobulle ni arrêt de focus.
  it('names each real route fact and the rendered stage count', () => {
    render(<ItineraryMetrics itinerary={itinerary} stageCount={3} />);
    const list = screen.getByRole('list', { name: 'Chiffres du parcours' });
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '12,5 kmDistance', '4 hDurée', '3Étapes', 'OuiBoucle',
    ]);
    expect(screen.queryByText('Difficile')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('does not invent absent facts and distinguishes a known non-loop from an unknown loop', () => {
    const { rerender, container } = render(<ItineraryMetrics itinerary={null} stageCount={0} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ItineraryMetrics itinerary={{ ...itinerary, distanceKm: '', durationHours: '', isLoop: false }} stageCount={0} />);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['NonBoucle']);
    rerender(<ItineraryMetrics itinerary={{ ...itinerary, distanceKm: '', durationHours: '', isLoop: null }} stageCount={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows exact source minutes in hours and minutes, with French decimal formatting', () => {
    const summary = parseItinerarySummary({ itinerary: { duration_min: 192, distance_km: 8.4 } });
    expect(summary?.durationMinutes).toBe(192);
    render(<ItineraryMetrics itinerary={summary} stageCount={0} />);
    expect(screen.getByText('Durée').closest('li')).toHaveTextContent('3 h 12 min');
    expect(screen.getByText('Distance').closest('li')).toHaveTextContent('8,4 km');
  });

  it('preserves minute precision and supports legacy fractional hours or durations below an hour', () => {
    const summary = parseItinerarySummary({ itinerary: { duration_min: 61 } });
    expect(summary?.durationHours).toBe('1.02');
    const { rerender } = render(<ItineraryMetrics itinerary={summary} stageCount={0} />);
    expect(screen.getByText('Durée').closest('li')).toHaveTextContent('1 h 1 min');
    rerender(<ItineraryMetrics itinerary={{ ...itinerary, durationHours: '3,2' }} stageCount={0} />);
    expect(screen.getByText('Durée').closest('li')).toHaveTextContent('3 h 12 min');
    rerender(<ItineraryMetrics itinerary={{ ...itinerary, durationMinutes: 45 }} stageCount={0} />);
    expect(screen.getByText('Durée').closest('li')).toHaveTextContent('45 min');
    expect(screen.queryByText(/0 h/)).not.toBeInTheDocument();
  });
});
