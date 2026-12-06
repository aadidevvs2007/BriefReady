"""Domain-specific missing-information and decision-gap engine."""

import re
from dataclasses import dataclass
from typing import Dict, List, Sequence
from app.schemas.analysis import MissingDecision, PriorityLevel, ProjectDomain, Requirement


@dataclass(frozen=True)
class ChecklistCriterion:
    """Single domain checklist criterion evaluated against extracted evidence."""

    key: str
    title: str
    category: str
    default_priority: PriorityLevel
    reason: str
    priority_reason: str
    suggested_question: str
    keywords: tuple[str, ...]
    matching_categories: tuple[str, ...] = ()
    treat_unclear_as_covered: bool = False


DOMAIN_CHECKLISTS: Dict[ProjectDomain, List[ChecklistCriterion]] = {
    "website": [
        ChecklistCriterion(
            key="page_count",
            title="Exact Page Count & Sitemap",
            category="scope",
            default_priority="HIGH",
            reason="The total number of pages and site structure are not explicitly specified.",
            priority_reason="Page count directly governs layout, navigation, and total implementation scope.",
            suggested_question="How many total pages are required, and what is the complete list of pages?",
            keywords=("page", "pages", "sitemap", "home", "about", "contact", "landing page"),
            matching_categories=("quantitative", "scope"),
        ),
        ChecklistCriterion(
            key="target_users",
            title="Target Audience & User Personas",
            category="scope",
            default_priority="MEDIUM",
            reason="Target users or audience segments are not stated in the request.",
            priority_reason="Knowing the audience guides information hierarchy, tone, and UX decisions.",
            suggested_question="Who are the primary visitors or target users for this website?",
            keywords=("target user", "audience", "visitors", "customers", "clients", "personas"),
        ),
        ChecklistCriterion(
            key="required_pages",
            title="Required Pages & Core Sections",
            category="deliverable",
            default_priority="HIGH",
            reason="Individual required pages or sections are not enumerated.",
            priority_reason="Without an explicit page list, deliverables remain ambiguous.",
            suggested_question="Which specific pages and sections must be included in the initial release?",
            keywords=("home", "about", "contact", "portfolio", "services", "pricing", "blog", "sections", "pages"),
            matching_categories=("deliverable",),
        ),
        ChecklistCriterion(
            key="content_responsibility",
            title="Copy, Imagery & Content Responsibility",
            category="responsibility",
            default_priority="MEDIUM",
            reason="It is unclear whether the client or developer supplies written copy, photos, and brand assets.",
            priority_reason="Missing client content often blocks visual layout and launch timelines.",
            suggested_question="Will you provide all copy, images, and branding assets, or is content creation in scope?",
            keywords=("copy", "images", "photos", "content", "assets", "text", "logo", "provide"),
            matching_categories=("responsibility",),
        ),
        ChecklistCriterion(
            key="hosting",
            title="Hosting, Domain & Deployment Ownership",
            category="technical",
            default_priority="MEDIUM",
            reason="Hosting provider, domain setup, and deployment environment are not specified.",
            priority_reason="Deployment environment affects build tooling, SSL setup, and handoff responsibilities.",
            suggested_question="Where should the website be hosted, and do you already have a domain configured?",
            keywords=("hosting", "host", "domain", "vercel", "netlify", "aws", "server", "deploy"),
            matching_categories=("technical",),
        ),
        ChecklistCriterion(
            key="responsive",
            title="Responsive & Device Support Expectations",
            category="quality",
            default_priority="LOW",
            reason="Mobile, tablet, and browser support expectations are not explicitly defined.",
            priority_reason="Clarifying device breakpoints prevents late visual QA rework.",
            suggested_question="Which devices and screen sizes must be supported and tested (mobile, tablet, desktop)?",
            keywords=("responsive", "mobile", "tablet", "desktop", "browser", "breakpoints"),
            matching_categories=("quality", "design"),
        ),
        ChecklistCriterion(
            key="deadline",
            title="Target Delivery Date & Milestones",
            category="deadline",
            default_priority="HIGH",
            reason="No delivery deadline or target launch schedule was provided in the request.",
            priority_reason="Timeline constraints determine phasing, scope prioritisation, and feasibility.",
            suggested_question="What is your target launch date or preferred milestone schedule?",
            keywords=("deadline", "due", "launch", "by ", "week", "month", "asap", "quickly", "date", "june", "july"),
            matching_categories=("deadline",),
            treat_unclear_as_covered=True,
        ),
        ChecklistCriterion(
            key="acceptance_criteria",
            title="Project Completion & Acceptance Criteria",
            category="quality",
            default_priority="MEDIUM",
            reason="Criteria defining when the project is considered complete and accepted are missing.",
            priority_reason="Clear sign-off criteria prevent scope disputes at handoff.",
            suggested_question="What criteria or testing milestones will define final sign-off and completion?",
            keywords=("acceptance", "sign-off", "sign off", "criteria", "testing", "handover", "handoff"),
        ),
    ],
    "ecommerce": [
        ChecklistCriterion(
            key="payment_gateway",
            title="Payment Gateway Provider",
            category="technical",
            default_priority="HIGH",
            reason="No specific payment processor (e.g., Stripe, Razorpay, PayPal) has been selected.",
            priority_reason="Payment provider choice dictates checkout architecture, fees, compliance, and regional availability.",
            suggested_question="Which payment gateway provider(s) should be integrated (e.g., Stripe, PayPal, Razorpay)?",
            keywords=("stripe", "paypal", "razorpay", "square", "adyen", "braintree", "paystack", "mollie", "klarna"),
            treat_unclear_as_covered=False,
        ),
        ChecklistCriterion(
            key="payment_methods",
            title="Supported Payment Methods & Currencies",
            category="functional",
            default_priority="HIGH",
            reason="Accepted payment methods (cards, wallets, UPI, COD) and currencies are unspecified.",
            priority_reason="Payment methods depend directly on the chosen gateway and target market.",
            suggested_question="Which payment methods and currencies must be supported at checkout?",
            keywords=("credit card", "debit card", "upi", "apple pay", "google pay", "wallet", "currency", "currencies", "cod"),
        ),
        ChecklistCriterion(
            key="product_catalogue",
            title="Product Catalogue Size & Variants",
            category="scope",
            default_priority="HIGH",
            reason="Catalogue size, categories, and product variants (sizes, colors, digital vs. physical) are missing.",
            priority_reason="Catalogue structure drives database modeling, filtering, and admin workflows.",
            suggested_question="Approximately how many products will you launch with, and do items have variants (size, color, digital)?",
            keywords=("catalogue", "catalog", "sku", "variants", "categories", "products", "digital", "physical"),
        ),
        ChecklistCriterion(
            key="shipping",
            title="Shipping Rules, Regions & Tax Calculation",
            category="functional",
            default_priority="HIGH",
            reason="Shipping zones, carrier integrations, and tax handling are not specified.",
            priority_reason="Shipping and tax rules are essential before checkout can be implemented.",
            suggested_question="Which shipping regions, rate rules (flat, weight-based, carrier API), and taxes apply?",
            keywords=("shipping", "delivery", "carrier", "fedex", "ups", "tax", "vat", "gst", "fulfillment"),
        ),
        ChecklistCriterion(
            key="inventory",
            title="Inventory Tracking & Stock Management",
            category="functional",
            default_priority="MEDIUM",
            reason="Stock management expectations (SKU tracking, low-stock alerts, out-of-stock rules) are absent.",
            priority_reason="Inventory rules affect checkout validation and admin dashboard scope.",
            suggested_question="Do you require automated stock tracking and out-of-stock handling?",
            keywords=("inventory", "stock", "sku", "warehouse", "out of stock"),
        ),
        ChecklistCriterion(
            key="authentication",
            title="Customer Accounts vs. Guest Checkout",
            category="functional",
            default_priority="MEDIUM",
            reason="It is unspecified whether shoppers require accounts, login, or guest checkout.",
            priority_reason="Authentication changes user flows, order history, and security requirements.",
            suggested_question="Should customers check out as guests, create accounts, or both?",
            keywords=("account", "login", "sign in", "signup", "register", "guest checkout", "authentication"),
        ),
        ChecklistCriterion(
            key="order_management",
            title="Order Management & Admin Workflow",
            category="functional",
            default_priority="MEDIUM",
            reason="Admin requirements for viewing orders, issuing refunds, and updating statuses are not specified.",
            priority_reason="Order management determines whether an admin panel or external dashboard is required.",
            suggested_question="How will your team manage orders, refunds, and status notifications after purchase?",
            keywords=("order management", "admin", "refund", "invoice", "order status", "dashboard"),
        ),
        ChecklistCriterion(
            key="deadline",
            title="Target Launch Date & Milestones",
            category="deadline",
            default_priority="HIGH",
            reason="No exact launch deadline or milestone schedule is stated in the request.",
            priority_reason="A confirmed date is needed to plan MVP scope and third-party gateway onboarding.",
            suggested_question="What is the target launch date for the store?",
            keywords=("deadline", "due", "launch", "asap", "quickly", "date"),
            matching_categories=("deadline",),
            treat_unclear_as_covered=True,
        ),
        ChecklistCriterion(
            key="content_responsibility",
            title="Product Data & Content Responsibility",
            category="responsibility",
            default_priority="MEDIUM",
            reason="Responsibility for uploading product descriptions, pricing, and images is unspecified.",
            priority_reason="Clarifying data entry ownership prevents launch delays.",
            suggested_question="Who will provide and upload the initial product catalog, images, and legal policies?",
            keywords=("upload", "copy", "images", "content", "policy", "privacy", "terms"),
            matching_categories=("responsibility",),
        ),
    ],
    "mobile_app": [
        ChecklistCriterion(
            key="platforms",
            title="Target Mobile Platforms (iOS / Android)",
            category="technical",
            default_priority="HIGH",
            reason="It is unclear whether the app targets iOS, Android, or both platforms.",
            priority_reason="Platform support drives framework selection, testing, and store submission effort.",
            suggested_question="Must the app launch on iOS, Android, or both simultaneously?",
            keywords=("ios", "android", "iphone", "ipad", "play store", "app store", "cross-platform", "react native", "flutter"),
        ),
        ChecklistCriterion(
            key="authentication",
            title="User Authentication & Session Flow",
            category="functional",
            default_priority="HIGH",
            reason="Authentication methods (email, OTP, social sign-in, biometrics) are not specified.",
            priority_reason="Auth underpins user identity, backend APIs, and data privacy.",
            suggested_question="What sign-in methods do users need (email/password, phone OTP, Apple/Google sign-in)?",
            keywords=("login", "auth", "authentication", "sign in", "biometric", "otp", "oauth"),
        ),
        ChecklistCriterion(
            key="storage",
            title="Local vs. Cloud Data Storage",
            category="technical",
            default_priority="HIGH",
            reason="Where user data is stored and persisted (on-device, cloud backend, or both) is unspecified.",
            priority_reason="Storage architecture determines backend infrastructure and privacy obligations.",
            suggested_question="Where should user and application data be stored (local device only, cloud backend, or synced)?",
            keywords=("storage", "database", "cloud", "local", "sqlite", "sync", "backend"),
        ),
        ChecklistCriterion(
            key="offline",
            title="Offline Functionality & Sync Behavior",
            category="technical",
            default_priority="MEDIUM",
            reason="Offline capabilities and conflict resolution rules are not clearly defined.",
            priority_reason="Offline support significantly impacts state management and sync logic.",
            suggested_question="Should the app work offline, and if so, which features must function without connectivity?",
            keywords=("offline", "no internet", "sync", "cache"),
        ),
        ChecklistCriterion(
            key="permissions",
            title="Device Permissions & Hardware Access",
            category="technical",
            default_priority="MEDIUM",
            reason="Required device permissions (camera, location, notifications, contacts) are unspecified.",
            priority_reason="OS permissions require UX prompts and App Store / Play Store justification.",
            suggested_question="Which device capabilities or permissions does the app need (camera, GPS, push notifications)?",
            keywords=("camera", "location", "gps", "notification", "push", "bluetooth", "permission", "microphone"),
        ),
        ChecklistCriterion(
            key="distribution",
            title="App Store Distribution & Developer Accounts",
            category="responsibility",
            default_priority="MEDIUM",
            reason="App store release ownership and developer account setup are not mentioned.",
            priority_reason="Store review timelines and account ownership affect release planning.",
            suggested_question="Will the app be published to Apple App Store / Google Play under your organization accounts?",
            keywords=("app store", "play store", "testflight", "apk", "ipa", "distribution", "publish", "enterprise"),
        ),
        ChecklistCriterion(
            key="deadline",
            title="Target Release Date",
            category="deadline",
            default_priority="HIGH",
            reason="No release timeline or submission date has been provided.",
            priority_reason="Store review cycles require buffer time before launch.",
            suggested_question="What is your target submission or release date?",
            keywords=("deadline", "due", "launch", "asap", "date"),
            matching_categories=("deadline",),
            treat_unclear_as_covered=True,
        ),
    ],
    "software_platform": [
        ChecklistCriterion(
            key="user_roles",
            title="User Roles & Access Permissions",
            category="functional",
            default_priority="HIGH",
            reason="Distinct user roles (e.g., admin, manager, member, viewer) and permissions are undefined.",
            priority_reason="Role boundaries dictate UI views, authorization checks, and data isolation.",
            suggested_question="What user roles will exist in the platform, and what permissions should each role have?",
            keywords=("role", "roles", "permission", "permissions", "rbac", "access control", "user types"),
        ),
        ChecklistCriterion(
            key="main_workflows",
            title="Primary User Workflows",
            category="functional",
            default_priority="HIGH",
            reason="End-to-end core user workflows and step-by-step outcomes are not specified.",
            priority_reason="Core workflows define the functional backbone of the platform.",
            suggested_question="What are the top 2-3 end-to-end workflows each user role must complete?",
            keywords=("workflow", "process", "pipeline", "step", "onboarding", "dashboard", "approval"),
        ),
        ChecklistCriterion(
            key="data_management",
            title="Data Model, Retention & Import/Export",
            category="technical",
            default_priority="MEDIUM",
            reason="Data entities, retention policies, and CSV/API import-export needs are unstated.",
            priority_reason="Data lifecycle rules affect database schema and compliance.",
            suggested_question="What core records will the system store, and do users need bulk import/export or audit history?",
            keywords=("data", "database", "export", "import", "csv", "audit", "retention", "backup"),
        ),
        ChecklistCriterion(
            key="integrations",
            title="Third-Party APIs & External Integrations",
            category="technical",
            default_priority="HIGH",
            reason="External integrations (SSO, CRM, webhooks, billing, email) are not clearly specified.",
            priority_reason="Third-party integrations often carry hidden complexity and external dependencies.",
            suggested_question="Which external tools, APIs, or authentication providers must the platform integrate with?",
            keywords=("integration", "api", "webhook", "sso", "crm", "erp", "slack", "email", "stripe"),
        ),
        ChecklistCriterion(
            key="security",
            title="Security & Compliance Expectations",
            category="quality",
            default_priority="HIGH",
            reason="Authentication, encryption, and compliance standards (SOC 2, GDPR, HIPAA) are unspecified.",
            priority_reason="Security controls shape architecture from day one and cannot be bolted on late.",
            suggested_question="Are there specific security controls or compliance frameworks the platform must meet?",
            keywords=("security", "encryption", "gdpr", "hipaa", "soc", "2fa", "mfa", "sso", "compliance"),
        ),
        ChecklistCriterion(
            key="deployment",
            title="Deployment Environment & Infrastructure",
            category="technical",
            default_priority="MEDIUM",
            reason="Target cloud/on-premise hosting and CI/CD ownership are not mentioned.",
            priority_reason="Deployment constraints determine containerization, networking, and operational handoff.",
            suggested_question="Where will the platform be deployed (your cloud account, managed SaaS hosting, or on-premise)?",
            keywords=("deploy", "cloud", "aws", "gcp", "azure", "docker", "on-prem", "hosting", "kubernetes"),
        ),
        ChecklistCriterion(
            key="deadline",
            title="Target Milestone & Launch Deadline",
            category="deadline",
            default_priority="HIGH",
            reason="No target delivery date or milestone schedule is stated.",
            priority_reason="Schedule expectations dictate MVP vs. Phase 2 scoping.",
            suggested_question="What is your target date for MVP delivery or pilot launch?",
            keywords=("deadline", "due", "launch", "asap", "date"),
            matching_categories=("deadline",),
            treat_unclear_as_covered=True,
        ),
    ],
    "general": [
        ChecklistCriterion(
            key="target_users",
            title="Target Users & Stakeholders",
            category="scope",
            default_priority="MEDIUM",
            reason="Target end users and stakeholders are not explicitly identified.",
            priority_reason="User context guides UX, permissions, and acceptance criteria.",
            suggested_question="Who will use the system directly, and who will review or administer it?",
            keywords=("user", "audience", "customer", "client", "team", "stakeholder"),
        ),
        ChecklistCriterion(
            key="deliverables",
            title="Concrete Deliverables & Scope Boundaries",
            category="deliverable",
            default_priority="HIGH",
            reason="Specific deliverables and out-of-scope boundaries are not enumerated.",
            priority_reason="Explicit deliverables prevent misunderstandings about what is included.",
            suggested_question="What exact deliverables do you expect at completion (codebase, deployed app, docs)?",
            keywords=("deliverable", "deliver", "build", "website", "app", "api", "dashboard"),
            matching_categories=("deliverable",),
        ),
        ChecklistCriterion(
            key="technical_constraints",
            title="Technical Stack & Hosting Constraints",
            category="technical",
            default_priority="MEDIUM",
            reason="Preferred technologies, integrations, or hosting requirements are unspecified.",
            priority_reason="Technical constraints determine architecture and maintenance handoff.",
            suggested_question="Do you have required frameworks, integrations, or hosting environments?",
            keywords=("react", "next", "python", "stack", "hosting", "api", "database", "cloud"),
            matching_categories=("technical",),
        ),
        ChecklistCriterion(
            key="deadline",
            title="Target Deadline & Schedule",
            category="deadline",
            default_priority="HIGH",
            reason="No completion deadline or milestone schedule was specified.",
            priority_reason="Timeline governs engineering capacity and MVP prioritization.",
            suggested_question="What is your target completion date or launch milestone?",
            keywords=("deadline", "due", "date", "asap", "quickly", "launch"),
            matching_categories=("deadline",),
            treat_unclear_as_covered=True,
        ),
        ChecklistCriterion(
            key="responsibilities",
            title="Client vs. Developer Responsibilities",
            category="responsibility",
            default_priority="MEDIUM",
            reason="Ownership of content, third-party accounts, and testing sign-off is unstated.",
            priority_reason="Clear ownership prevents blocking waits during execution.",
            suggested_question="Which assets, accounts, or content will you supply vs. what should the developer handle?",
            keywords=("provide", "supply", "responsibility", "client", "assets", "content"),
            matching_categories=("responsibility",),
        ),
        ChecklistCriterion(
            key="acceptance_criteria",
            title="Acceptance Criteria",
            category="quality",
            default_priority="MEDIUM",
            reason="No objective criteria for project acceptance are defined.",
            priority_reason="Agreed acceptance criteria provide clear completion boundaries.",
            suggested_question="How will we verify and sign off on project completion?",
            keywords=("acceptance", "criteria", "sign-off", "complete", "testing"),
        ),
    ],
}


def _criterion_is_satisfied(
    criterion: ChecklistCriterion,
    original_request_lower: str,
    requirements: Sequence[Requirement],
) -> tuple[bool, List[str]]:
    """Determine if a domain checklist item is already addressed in the request."""
    related_ids: List[str] = []

    for req in requirements:
        req_text = f"{req.title} {req.description} {req.evidence_quote or ''}".lower()
        cat_match = req.category in criterion.matching_categories
        kw_match = any(
            re.search(rf"\b{re.escape(kw.strip())}\b", req_text)
            for kw in criterion.keywords
            if kw.strip()
        )
        if cat_match or kw_match:
            related_ids.append(req.id)
            if req.status == "CONFIRMED":
                return True, related_ids
            if req.status == "UNCLEAR" and criterion.treat_unclear_as_covered:
                # Treat unclear deadline/requirement as already tracked in UNCLEAR list
                # so we do not duplicate the same issue across UNCLEAR and MISSING.
                return True, related_ids

    # Secondary check on raw text only for concrete mentions when extractor missed a category.
    if criterion.key == "deadline":
        if re.search(
            r"\b(?:asap|quickly|urgent|deadline|by\s+\w+|june|july|august|september|october|november|december|january|february|march|april|may|\d{4}-\d{2}-\d{2})\b",
            original_request_lower,
        ):
            return True, related_ids

    if criterion.key == "payment_gateway":
        if re.search(r"\b(?:stripe|paypal|razorpay|square|adyen|braintree)\b", original_request_lower):
            return True, related_ids

    return False, related_ids


def detect_missing_decisions(
    original_request: str,
    project_domain: ProjectDomain,
    requirements: Sequence[Requirement],
) -> List[MissingDecision]:
    """Identify domain-relevant missing decisions without fabricating evidence quotes."""
    checklist = DOMAIN_CHECKLISTS.get(project_domain, DOMAIN_CHECKLISTS["general"])
    request_lower = original_request.lower()

    # For e-commerce, also verify key website fundamentals if not already in checklist.
    criteria = list(checklist)
    if project_domain == "ecommerce":
        existing_keys = {c.key for c in criteria}
        for web_item in DOMAIN_CHECKLISTS["website"]:
            if web_item.key in {"hosting", "acceptance_criteria"} and web_item.key not in existing_keys:
                criteria.append(web_item)

    missing: List[MissingDecision] = []
    counter = 1

    for criterion in criteria:
        satisfied, related_ids = _criterion_is_satisfied(
            criterion, request_lower, requirements
        )
        if satisfied:
            continue

        # Context-sensitive guard: avoid demanding payment_methods if user explicitly
        # asked only to "view products" without any payment/checkout/storefront mention.
        if project_domain == "ecommerce" and criterion.key in {
            "payment_gateway",
            "payment_methods",
            "shipping",
            "order_management",
        }:
            has_commerce_intent = bool(
                re.search(
                    r"\b(?:e-?commerce|store|bookstore|marketplace|shop|checkout|payment|payments|buy|cart|sell|order|shipping|stripe|paypal|razorpay)\b",
                    request_lower,
                )
            )
            if not has_commerce_intent:
                continue

        missing.append(
            MissingDecision(
                id=f"MIS-{counter:03d}",
                title=criterion.title,
                category=criterion.category,
                reason=criterion.reason,
                priority=criterion.default_priority,
                priority_reason=criterion.priority_reason,
                suggested_question=criterion.suggested_question,
                related_requirement_ids=related_ids,
            )
        )
        counter += 1

    return missing
