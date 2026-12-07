"""Permanent, locally authored architectural finishes. No textures or live data."""

def build_reception(*, slab, wall_rect, floor_rect, face, wordmark):
    # Engraved brand wall, with an enamel inset, fluted oak and brass reveals.
    # Same north wall as the old relief, well clear of the counter.
    slab("Reception / green enamel tablet", .35, 1.15, -4.43, 4.55, 1.28, .12, "ink", .04)
    wall_rect("Reception / enamel face", .35, 1.19, -4.365, 4.47, 1.20, "green")
    wall_rect("Reception / brass datum", .39, 1.45, -4.358, 3.29, .026, "bronze")
    wordmark(face, "MARKET DESK", .43, 1.66, -4.353, .220, .385, stroke=.023)
    for i in range(8):
        x = -4.04 + .148*i
        slab("Reception / oak battens", x, .59, -4.45, .087, 2.04, .108,
             "oak" if i % 3 else "walnut2")
    # An actual visitor bench replaces the service racks beside the concierge.
    # Its uprights stay inside the original occupied cabinet footprints.
    for x in (-3.90, -3.14):
        slab("Reception / bench support", x, .045, 2.05, .15, .39, .62, "slate")
    slab("Reception / walnut bench rail", -3.525, .405, 2.05, 1.44, .09, .68, "walnut", .04)
    for x in (-3.89, -3.16):
        slab("Reception / upholstered visitor seat", x, .49, 2.05, .675, .115, .64, "sage", .05)
        slab("Reception / upholstered back", x, .57, 2.34, .675, .48, .094, "green", .035)
    # The mat and inlay are flush; nothing is added to the approach collision.
    floor_rect("Reception / wool runner", -.27, .018, 2.47, 2.60, .61, "shadow")
    for x in (-1.49, .95):
        floor_rect("Reception / inset edging", x, .021, 2.47, .022, .55, "lightstone")


def fitted_circulation(level, *, floor_rect):
    # A continuous honed-stone path leads from lift to the rooms. This is a
    # finish, not a change in floor height or a promise of an interaction.
    floor_rect("Circulation / honed inset", .08, .016, 3.70, 14.62, .76, "lightstone")
    floor_rect("Circulation / bronze reveal", .08, .019, 3.342, 14.62, .034, "bronze")
    for i in range(1, 6):
        floor_rect("Circulation / stone joint", -7.23 + i*2.42, .020, 3.70, .015, .68, "shadow")


def build_crown(level, *, slab, wall_rect, face, wordmark):
    if level != 3:
        return
    # Built into the existing roof parapet: visible from the initial exterior
    # camera without closing any of the openings used in first person.
    slab("Crown / recessed tenant fascia", -2.35, 3.298, 4.868, 6.18, .407, .112, "ink", .02)
    wall_rect("Crown / bronze endcap", -5.295, 3.332, 4.929, .056, .337, "bronze")
    wordmark(face, "MARKET DESK", -2.33, 3.347, 4.932, .310, .285, stroke=.022)
