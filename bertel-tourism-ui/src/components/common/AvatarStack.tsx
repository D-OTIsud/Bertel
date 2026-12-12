import { avatarColors } from '../../lib/theme';
import type { PresenceMember } from '../../types/domain';

interface AvatarStackProps {
  people: PresenceMember[];
}

export function AvatarStack({ people }: AvatarStackProps) {
  const visiblePeople = people.slice(0, 3);
  const overflow = people.length - visiblePeople.length;

  if (visiblePeople.length === 0) {
    return null;
  }

  return (
    <div className="avatar-stack" aria-label={`${people.length} utilisateurs presents`}>
      {visiblePeople.map((person) => (
        <span
          key={person.userId}
          className="avatar-chip"
          style={avatarColors(person.color)}
          title={person.name}
        >
          {person.avatar}
        </span>
      ))}
      {overflow > 0 ? <span className="avatar-chip avatar-chip--overflow" style={avatarColors()}>+{overflow}</span> : null}
    </div>
  );
}
