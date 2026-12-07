"""2F lounge and pantry, inset into the existing break-area collision bounds."""


def build_lounge(level, *, slab, wall_rect, floor_rect, face, rod, oval, details_only=False):
    """Build cutaway furniture or a light first-person detail pass (not both).

    Replace the old 2F lounge and low table when calling the base pass. Every
    upright remains inside those two existing occupied footprints. Floor
    graphics are flat. The visual details do not add interactive fixtures.
    """
    if level != 2:
        return

    def panel(label, x, y, z, w, h, m):
        # Inside-facing paint looks towards the office rather than the facade.
        face(label, [(x-w/2, y, z), (x-w/2, y+h, z),
                     (x+w/2, y+h, z), (x+w/2, y, z)], m)

    if details_only:
        # Subtle floor stitching, woven sofa piping and clear appliance cues
        # are kept out of the small overview, where they would alias to noise.
        for z in (.84, 3.04):
            floor_rect("Break lounge / rug stitch", -3.29, .020, z, 3.23, .022, "stone")
        for x in (-4.48, -3.77):
            panel("Break lounge / welted cushion", x, .498, 2.248, .66, .022, "glass")
        for n in range(3):
            panel("Pantry / status indicator", -2.66 + .048*n, 1.222, 2.370, .023, .018,
                  ("lamp", "sage", "sage")[n])
        panel("Pantry / water fill slot", -1.88, .71, 2.432, .120, .100, "slate")
        panel("Pantry / twin water keys", -1.88, .836, 2.432, .115, .029, "glass")
        floor_rect("Pantry / water drip tray", -1.88, .704, 2.407, .13, .08, "silver")
        for x in (-2.99, -2.78, -2.57, -2.36):
            for y in (1.301, 1.518):
                panel("Pantry / locker tag", x+.050, y, 2.806, .039, .016, "bronze")
        # Two little ceramic silhouettes, not an animated occupied table.
        oval("Break lounge / ceramic mug", -4.16, .502, 1.21, .10, .095, .10, "cream", 6)
        panel("Break lounge / cup handle", -4.095, .532, 1.20, .030, .036, "cream")
        oval("Pantry / espresso cup", -2.56, .972, 2.28, .103, .061, .103, "cream", 6)
        return

    # Booth and coffee table occupy the former sofa and table rectangles. The
    # rest of the research studio keeps its sightlines and east/west movement.
    floor_rect("Break lounge / wool inset", -3.29, .018, 1.95, 3.32, 2.25, "sage")
    slab("Break lounge / oak seat base", -4.09, .026, 2.57, 1.63, .374, .69, "oak")
    slab("Break lounge / deep indigo bench", -4.09, .39, 2.54, 1.66, .135, .66, "blue", .05)
    slab("Break lounge / upholstered back", -4.09, .51, 2.833, 1.64, .484, .124, "blue")
    for x, material in [(-4.47, "aqua"), (-3.73, "glass")]:
        slab("Break lounge / loose bolster", x, .545, 2.748, .59, .24, .105, material)
    slab("Break lounge / table pedestal", -3.91, .05, 1.24, .20, .357, .26, "slate")
    oval("Break lounge / shared table", -3.91, .407, 1.24, .90, .095, .60, "oaklight", 6)

    # Deep-green casework and oatmeal worktop echo the building finishes.
    slab("Pantry / fitted cabinet", -2.66, .045, 2.59, 1.19, .865, .66, "green")
    slab("Pantry / stone worktop", -2.66, .91, 2.568, 1.23, .060, .71, "lightstone")
    for x in (-2.95, -2.38):
        panel("Pantry / cabinetry reveal", x, .139, 2.258, .515, .685, "sage")
        panel("Pantry / bronze pull", x, .771, 2.257, .166, .023, "bronze")
    slab("Pantry / espresso machine body", -2.69, .971, 2.498, .47, .308, .252, "ink")
    panel("Pantry / espresso fascia", -2.69, 1.154, 2.370, .42, .108, "silver")
    panel("Pantry / espresso service recess", -2.69, 1.002, 2.369, .36, .148, "slate")
    floor_rect("Pantry / portafilter sill", -2.69, .995, 2.329, .41, .077, "silver")

    slab("Pantry / steel water dispenser", -1.88, .04, 2.62, .394, .91, .372, "silver")
    oval("Pantry / blue water reservoir", -1.88, .952, 2.62, .303, .35, .303, "aqua", 6)
    floor_rect("Pantry / water reservoir cap", -1.88, 1.303, 2.62, .117, .115, "glass")

    # The upper cabinet is a freestanding hutch, visibly supported above the
    # worktop. Avoid a floating cabinet where there is no actual wall.
    for x in (-3.10, -2.24):
        slab("Pantry / locker hutch support", x, .964, 2.891, .044, .336, .050, "ink")
    slab("Pantry / day locker hutch", -2.67, 1.287, 2.937, .916, .449, .26, "blue")
    for i, x in enumerate((-2.99, -2.78, -2.57, -2.36)):
        for y in (1.303, 1.520):
            panel("Pantry / locker door", x, y, 2.806, .178, .198,
                  ("aqua", "sage", "silver", "aqua")[i])
