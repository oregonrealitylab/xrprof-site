// Starting checklists for a new project. A preset names the tasks and, for animation tasks,
// which clips in the uploaded model each one should play. Clips are matched by name when the
// model is uploaded; anything that doesn't match can be picked by hand in project setup.
export const PRESETS = [
  {
    id: 'blue-whale',
    name: 'Blue whale: model, swim, feeding',
    intro: 'Thank you for reviewing this blue whale for the Hatfield Marine Science Center AR exhibit. ' +
      'Work through the checklist in order. Each one opens the whale in 3D, with a short guide the first time. Point at any spot to leave a comment exactly there.',
    tasks: [
      {
        id: 'model', kind: 'model', title: 'Review 3D Model',
        guide: 'Look at the body shape and the skin.\n' +
          '- Overall proportions: head, body, tail stock, flukes\n' +
          '- Rostrum, jaw line and the splash guard around the blowholes\n' +
          '- Dorsal fin: size and how far back it sits\n' +
          '- Flippers: length, shape, position, and the pale underside\n' +
          '- Throat pleats: how many, and how far back and up the sides they run\n' +
          '- Skin colour and mottling: tone, spot size, where it is dense or sparse\n' +
          '- Eye, baleen and the inside of the mouth\n' +
          'Use Plain skin to judge shape without the texture.',
      },
      {
        id: 'swim', kind: 'animation', title: 'Review Swim Animation',
        clips: [{ match: /swim/i, label: 'Swim loop' }],
        guide: 'This loop repeats while the whale cruises. One tailbeat takes 4 seconds at normal speed.\n' +
          '- Tailbeat rate and how far the flukes sweep\n' +
          '- Where along the body the bending starts\n' +
          '- Fluke angle and how the tips flex\n' +
          '- Flipper posture and how much they move\n' +
          '- Head and body motion against the tail\n' +
          'Slow the animation right down with the speed slider to study one stroke.',
      },
      {
        id: 'feed', kind: 'animation', title: 'Review Eating Animation',
        clips: [{ match: /upright/i, label: 'Lunge, upright' }, { match: /side/i, label: 'Lunge, rolled on side' }],
        guide: 'A lunge feed in two versions: upright, and rolled 90 degrees onto its side. Each runs 13 seconds.\n' +
          '- Approach: acceleration and pitch\n' +
          '- Timing of the roll against the mouth opening\n' +
          '- Gape angle and how the head and jaw move\n' +
          '- Throat pouch: how far it inflates, how far back, and when\n' +
          '- Mouth closing, braking, and the return to normal swimming\n' +
          'Known shortcut: the pouch drains in about 4 seconds here; a real whale takes 30 seconds or more.',
      },
    ],
  },
  {
    id: 'model-and-clips',
    name: 'Model, then one task per animation',
    intro: 'Work through the checklist in order. Each one opens the model in 3D, with a short guide the first time. Point at any spot to leave a comment exactly there.',
    tasks: [{ id: 'model', kind: 'model', title: 'Review 3D Model', guide: 'Look at the overall shape, proportions, surface detail and colour.' }],
    perClip: true,
  },
  { id: 'blank', name: 'Blank: I will add tasks myself', intro: '', tasks: [] },
];

// Turn a preset into a saved task list for one uploaded model and its clip names.
export function buildTasks(preset, fileId, clipNames) {
  const tasks = preset.tasks.map((t) => ({
    id: t.id, kind: t.kind, title: t.title, guide: t.guide || '', file: fileId,
    clips: (t.clips || []).map((c) => {
      const name = clipNames.find((n) => c.match.test(n));
      return name ? { name, label: c.label } : null;
    }).filter(Boolean),
  }));
  if (preset.perClip)
    clipNames.forEach((name, i) => tasks.push({
      id: 'clip-' + (i + 1), kind: 'animation', title: 'Review animation: ' + name.replace(/_/g, ' '),
      guide: 'Play, pause and slow the animation. Double-click (or double-tap) the model to comment on a spot at that moment.',
      file: fileId, clips: [{ name, label: name.replace(/_/g, ' ') }],
    }));
  return tasks;
}
