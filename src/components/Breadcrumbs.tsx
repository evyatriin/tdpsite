import Link from 'next/link';

interface BreadcrumbItem {
    label: string;
    href?: string;
}

interface BreadcrumbsProps {
    items: BreadcrumbItem[];
    backHref?: string;
    backLabel?: string;
    title?: string;
    description?: string;
}

export default function Breadcrumbs({ items, backHref, backLabel, title, description }: BreadcrumbsProps) {
    return (
        <div className="page-shell-header">
            <div className="breadcrumb-row">
                {backHref && backLabel ? (
                    <Link href={backHref} className="back-pill">
                        ← {backLabel}
                    </Link>
                ) : null}
                <nav aria-label="Breadcrumb">
                    <ol className="breadcrumb-list">
                        {items.map((item, index) => (
                            <li key={`${item.label}-${index}`} className="breadcrumb-item">
                                {item.href && index !== items.length - 1 ? (
                                    <Link href={item.href}>{item.label}</Link>
                                ) : (
                                    <span>{item.label}</span>
                                )}
                            </li>
                        ))}
                    </ol>
                </nav>
            </div>
            {title ? <h1 className="section-title">{title}</h1> : null}
            {description ? <p className="page-shell-description">{description}</p> : null}
        </div>
    );
}
