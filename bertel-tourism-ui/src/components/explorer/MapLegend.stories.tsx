import type { Meta, StoryObj } from '@storybook/nextjs';
import { MapLegend } from './MapLegend';
import '../../fonts.css';

const meta = {
  id: 'explorer-map-legend',
  title: 'Explorer/Légende de la carte',
  component: MapLegend,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  decorators: [(Story) => (
    <div className="app-fonts" style={{ padding: 24, fontFamily: 'var(--font-sans), sans-serif' }}>
      <button type="button" className="ghost-button">Avant la carte</button>
      <div style={{ position: 'relative', height: 420, overflow: 'hidden', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12 }}>
        <Story />
      </div>
      <button type="button" className="ghost-button">Après la carte</button>
    </div>
  )],
} satisfies Meta<typeof MapLegend>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
