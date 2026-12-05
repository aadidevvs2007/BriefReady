"""Requirement and decision dependency analysis engine."""

from typing import List, Sequence
from app.schemas.analysis import DependencyEdge, MissingDecision, Requirement


DEPENDENCY_RULES = [
    (
        ("payment", "checkout", "billing", "stripe", "paypal", "razorpay"),
        ("payment gateway", "gateway"),
        ("payment method", "currencies", "wallet", "card", "upi"),
        "Payment functionality -> Payment gateway -> Supported payment methods",
        "Supported payment methods, checkout flow, and regional compliance depend directly on which payment gateway is selected.",
    ),
    (
        ("catalogue", "catalog", "products", "store", "shop", "e-commerce", "ecommerce"),
        ("catalogue", "product", "inventory"),
        ("shipping", "inventory", "order management", "stock"),
        "Product catalogue -> Inventory tracking -> Shipping & order management",
        "Physical vs. digital product structure determines inventory tracking, shipping calculations, and order fulfillment workflows.",
    ),
    (
        ("account", "login", "auth", "user", "dashboard", "platform"),
        ("user roles", "authentication", "auth"),
        ("permissions", "security", "workflows", "data management"),
        "Authentication -> User roles -> Permissions & security controls",
        "Role-based access permissions and data isolation cannot be finalized until authentication and user roles are defined.",
    ),
    (
        ("offline", "sync", "mobile"),
        ("offline", "storage"),
        ("sync", "storage", "cloud", "distribution"),
        "Offline mode -> Local storage -> Synchronization strategy",
        "Offline operation determines local persistence format and how synchronization conflicts are resolved when reconnecting.",
    ),
    (
        ("page", "pages", "portfolio", "website", "sections"),
        ("page count", "required pages", "sitemap"),
        ("content", "copy", "images", "responsive", "acceptance"),
        "Page list -> Content ownership -> Layout & acceptance criteria",
        "Design layout, content delivery schedule, and final sign-off criteria depend on confirming the exact page count and sections.",
    ),
]


def analyze_dependencies(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
) -> List[DependencyEdge]:
    """Identify explainable dependency chains between requirements and unresolved decisions."""
    edges: List[DependencyEdge] = []
    seen_relationships: set[str] = set()

    req_corpus = " ".join(
        f"{r.title} {r.description}".lower() for r in requirements
    )
    decision_corpus = " ".join(
        f"{d.title} {d.reason}".lower() for d in missing_decisions
    )
    full_corpus = f"{req_corpus} {decision_corpus}"

    for trigger_kws, mid_kws, target_kws, rel_label, impact in DEPENDENCY_RULES:
        if rel_label in seen_relationships:
            continue
        has_trigger = any(kw in full_corpus for kw in trigger_kws)
        if not has_trigger:
            continue

        # Find best matching source requirement or missing decision
        source_id = "SCOPE"
        source_label = "Project Scope"
        for req in requirements:
            text = f"{req.title} {req.description}".lower()
            if any(kw in text for kw in trigger_kws) or any(kw in text for kw in mid_kws):
                source_id = req.id
                source_label = req.title
                break

        target_id = "DECISION"
        target_label = "Downstream Scope Decision"
        for dec in missing_decisions:
            text = f"{dec.title} {dec.reason}".lower()
            if any(kw in text for kw in target_kws) or any(kw in text for kw in mid_kws):
                target_id = dec.id
                target_label = dec.title
                break

        if source_id == "SCOPE" and target_id == "DECISION":
            continue

        seen_relationships.add(rel_label)
        edges.append(
            DependencyEdge(
                id=f"DEP-{len(edges) + 1:03d}",
                source_id=source_id,
                source_label=source_label,
                target_id=target_id,
                target_label=target_label,
                relationship=rel_label,
                impact_explanation=impact,
            )
        )

    return edges
