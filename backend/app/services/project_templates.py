"""Starter construction plans that project managers can adapt.

Completion criteria are written so that most of them can be checked from
site photos, because the AI uses them to measure stage progress.
"""


def _stage(
    name: str,
    duration_days: int,
    description: str,
    activities: list[str],
    completion_criteria: list[str],
) -> dict:
    return {
        "name": name,
        "duration_days": duration_days,
        "description": description,
        "activities": activities,
        "completion_criteria": completion_criteria,
    }


NEW_BUILD_STAGES = [
    _stage(
        "Site preparation and mobilisation",
        7,
        "Prepare the site, set up temporary facilities and mark out the building.",
        [
            "Clear vegetation and debris",
            "Install site fencing and signage",
            "Set up site office, welfare and storage",
            "Arrange temporary power and water",
            "Set out building lines and levels",
        ],
        [
            "Site fenced and signed",
            "Site office and welfare facilities in place",
            "Building footprint marked out",
        ],
    ),
    _stage(
        "Excavation and earthworks",
        10,
        "Excavate for foundations and services and bring the ground to formation level.",
        [
            "Strip topsoil",
            "Excavate foundation trenches or pads",
            "Remove or stockpile spoil",
            "Install temporary shoring where needed",
            "Compact formation",
        ],
        [
            "Foundation excavations complete to design depth",
            "Formation levels compacted",
            "Excavations inspected before concrete",
        ],
    ),
    _stage(
        "Foundations",
        14,
        "Build footings and substructure up to ground floor level.",
        [
            "Place blinding concrete",
            "Fix reinforcement and formwork",
            "Pour foundation concrete",
            "Build substructure walls or columns",
            "Apply damp-proof course and membrane",
        ],
        [
            "Foundation concrete poured",
            "Substructure built to ground floor level",
            "Damp-proof course installed",
        ],
    ),
    _stage(
        "Ground floor slab",
        7,
        "Lay the ground-bearing or suspended ground floor slab.",
        [
            "Lay and compact hardcore",
            "Install under-slab services and ducts",
            "Lay damp-proof membrane and insulation",
            "Fix slab reinforcement",
            "Pour and finish the slab",
        ],
        [
            "Under-slab services installed",
            "Ground floor slab poured and finished",
        ],
    ),
    _stage(
        "Structural frame",
        30,
        "Erect the superstructure: columns, beams, upper floors and stairs.",
        [
            "Erect columns and beams",
            "Form and pour upper floor slabs",
            "Build load-bearing walls",
            "Install stair structures",
        ],
        [
            "Frame complete to roof level",
            "All upper floor slabs poured",
            "Stair structures installed",
        ],
    ),
    _stage(
        "Roofing",
        14,
        "Build the roof structure and make the building watertight from above.",
        [
            "Install roof structure (trusses or slab)",
            "Fit roof insulation and membrane",
            "Lay roof covering",
            "Install gutters and downpipes",
            "Fit flashings",
        ],
        [
            "Roof structure complete",
            "Roof covering installed",
            "Gutters and downpipes fitted",
        ],
    ),
    _stage(
        "External walls and envelope",
        21,
        "Close in the building with external walls, cladding and insulation.",
        [
            "Build external masonry or cladding",
            "Install wall insulation",
            "Fit lintels and cavity trays",
            "Render or finish facade",
        ],
        [
            "External walls complete on all elevations",
            "Facade finish applied",
        ],
    ),
    _stage(
        "Windows and external doors",
        7,
        "Install windows and external doors so the building is weathertight.",
        [
            "Install window frames and glazing",
            "Hang external doors",
            "Seal frames to openings",
        ],
        [
            "All windows installed",
            "All external doors installed",
            "Building weathertight",
        ],
    ),
    _stage(
        "MEP rough-in",
        21,
        "First-fix mechanical, electrical and plumbing services before walls are closed.",
        [
            "Run electrical conduits and cables",
            "Install water supply and drainage pipework",
            "Install HVAC ducts and pipework",
            "Fix back boxes and outlets",
            "Pressure-test pipework",
        ],
        [
            "Electrical first fix complete",
            "Plumbing first fix complete and pressure tested",
            "HVAC ducts and pipework installed",
        ],
    ),
    _stage(
        "Internal walls and plastering",
        21,
        "Build partitions and plaster or board walls and ceilings.",
        [
            "Build internal partitions",
            "Fix plasterboard to walls and ceilings",
            "Plaster or skim walls and ceilings",
            "Install ceiling grids where specified",
        ],
        [
            "All partitions built",
            "Walls and ceilings plastered or boarded",
        ],
    ),
    _stage(
        "Flooring and tiling",
        14,
        "Lay screeds and floor finishes and tile wet areas.",
        [
            "Lay floor screed",
            "Install floor finishes",
            "Tile bathrooms and kitchens",
            "Grout and seal tiles",
        ],
        [
            "Screeds laid",
            "Floor finishes installed in all areas",
            "Wall and floor tiling complete in wet areas",
        ],
    ),
    _stage(
        "Joinery and fit-out",
        14,
        "Install internal doors, kitchens, wardrobes and other fitted items.",
        [
            "Hang internal doors and fit frames",
            "Install skirting and architraves",
            "Install kitchen units and worktops",
            "Install wardrobes and built-in storage",
        ],
        [
            "Internal doors hung",
            "Skirting and architraves fitted",
            "Kitchen units installed",
        ],
    ),
    _stage(
        "Painting and finishes",
        14,
        "Prepare surfaces and apply decorative finishes.",
        [
            "Fill and sand surfaces",
            "Prime walls, ceilings and joinery",
            "Apply finish coats",
            "Touch up after other trades",
        ],
        [
            "Walls and ceilings painted",
            "Joinery painted or finished",
        ],
    ),
    _stage(
        "MEP final fix and commissioning",
        10,
        "Fit and test final services.",
        [
            "Fit sockets, switches and light fittings",
            "Install sanitaryware and taps",
            "Install boilers, AC units and radiators",
            "Test and commission all systems",
        ],
        [
            "Electrical fittings installed",
            "Sanitaryware installed",
            "Systems tested and commissioned",
        ],
    ),
    _stage(
        "External works and landscaping",
        14,
        "Complete driveways, paths, drainage and landscaping around the building.",
        [
            "Connect external drainage",
            "Lay driveways and paths",
            "Build boundary walls and fencing",
            "Complete soft landscaping",
        ],
        [
            "Driveways and paths laid",
            "Boundary treatments complete",
            "Landscaping complete",
        ],
    ),
    _stage(
        "Snagging and handover",
        7,
        "Fix defects, clean the building and hand over to the client.",
        [
            "Carry out snagging inspection",
            "Rectify defects",
            "Final clean",
            "Collect certificates and manuals",
            "Hand over keys to the client",
        ],
        [
            "Snag list closed out",
            "Building cleaned",
            "Handover documents delivered",
        ],
    ),
]


RENOVATION_STAGES = [
    _stage(
        "Survey and site protection",
        3,
        "Record existing conditions and protect areas that stay in use.",
        [
            "Survey and photograph existing condition",
            "Isolate services in the work area",
            "Protect floors, fixtures and furniture",
            "Set up dust screens and access routes",
        ],
        [
            "Existing condition recorded",
            "Protection and dust screens installed",
        ],
    ),
    _stage(
        "Demolition and strip-out",
        7,
        "Remove existing finishes, fixtures and elements that will be replaced.",
        [
            "Strip out kitchens, bathrooms and fittings",
            "Remove old flooring and wall finishes",
            "Demolish walls marked for removal",
            "Remove waste from site",
        ],
        [
            "Strip-out complete",
            "Waste removed from site",
        ],
    ),
    _stage(
        "Structural repairs and alterations",
        10,
        "Repair damaged structure and make planned structural changes.",
        [
            "Install beams or lintels for new openings",
            "Repair damaged walls, floors or roof members",
            "Treat damp or rot",
            "Form new openings",
        ],
        [
            "New openings formed and supported",
            "Structural repairs complete",
        ],
    ),
    _stage(
        "MEP rough-in",
        10,
        "Rewire, replumb and update mechanical services before walls are closed.",
        [
            "Rewire circuits and install new conduits",
            "Reroute water supply and drainage",
            "Install ducts and heating pipework",
            "Fix back boxes for new outlets",
        ],
        [
            "Electrical first fix complete",
            "Plumbing first fix complete and pressure tested",
        ],
    ),
    _stage(
        "Walls, ceilings and plastering",
        10,
        "Build new partitions and plaster or board walls and ceilings.",
        [
            "Build new partitions",
            "Board or plaster walls and ceilings",
            "Patch and repair existing plaster",
        ],
        [
            "Walls and ceilings plastered or boarded",
            "Existing surfaces repaired",
        ],
    ),
    _stage(
        "Windows and doors",
        5,
        "Replace windows and doors that are part of the renovation.",
        [
            "Remove old windows and doors",
            "Install new frames and glazing",
            "Seal and finish around openings",
        ],
        [
            "New windows installed",
            "New doors installed",
        ],
    ),
    _stage(
        "Flooring",
        7,
        "Prepare subfloors and lay new floor finishes.",
        [
            "Level and prepare subfloor",
            "Lay underlay",
            "Install new floor finishes",
            "Fit thresholds and trims",
        ],
        [
            "Subfloor prepared",
            "New flooring installed",
        ],
    ),
    _stage(
        "Kitchen and bathroom installation",
        10,
        "Install new kitchens and bathrooms.",
        [
            "Waterproof wet areas",
            "Tile walls and floors",
            "Install kitchen units and worktops",
            "Install sanitaryware and showers",
        ],
        [
            "Wet areas waterproofed and tiled",
            "Kitchen units and worktops installed",
            "Sanitaryware installed",
        ],
    ),
    _stage(
        "Painting and decorating",
        7,
        "Prepare surfaces and apply finishes.",
        [
            "Fill and sand surfaces",
            "Prime new plaster and joinery",
            "Apply finish coats",
        ],
        [
            "Walls and ceilings painted",
            "Joinery painted or finished",
        ],
    ),
    _stage(
        "Fixtures, fittings and final fix",
        5,
        "Fit final services and fixtures and test everything.",
        [
            "Fit sockets, switches and light fittings",
            "Connect taps, appliances and heating",
            "Fit door hardware and accessories",
            "Test electrical and plumbing systems",
        ],
        [
            "Electrical fittings installed",
            "Appliances and fixtures connected",
            "Systems tested",
        ],
    ),
    _stage(
        "Cleaning, snagging and handover",
        3,
        "Remove protection, fix defects and hand back to the client.",
        [
            "Remove protection and dust screens",
            "Carry out snagging inspection",
            "Rectify defects",
            "Final clean and handover",
        ],
        [
            "Protection removed",
            "Snag list closed out",
            "Handed over to the client",
        ],
    ),
]


TEMPLATES = [
    {
        "id": "new_build",
        "name": "Full construction",
        "summary": (
            "New building from site preparation to handover: groundworks, "
            "structure, envelope, services, finishes and external works."
        ),
        "project_type": "residential",
        "stages": NEW_BUILD_STAGES,
    },
    {
        "id": "renovation",
        "name": "Renovation",
        "summary": (
            "Existing building upgrade: protection, strip-out, structural "
            "repairs, services, kitchens, bathrooms and finishes."
        ),
        "project_type": "renovation",
        "stages": RENOVATION_STAGES,
    },
]


def list_templates() -> list[dict]:
    return TEMPLATES
