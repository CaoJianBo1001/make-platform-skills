// Shared by the design-plan validator and the AntD foundation. This file has no runtime dependencies.
const frameworkLayout = (mode, regions) => Object.freeze({ mode, regions: Object.freeze(regions) });

export const frameworkLayouts = Object.freeze({
  sidebar: frameworkLayout('single', ['main']),
  'double-sidebar': frameworkLayout('double', ['main']),
  top: frameworkLayout('top', ['main']),
  'main-aside': frameworkLayout('header', ['main', 'aside']),
  canvas: frameworkLayout('bottom', ['rail', 'main', 'aside']),
});
