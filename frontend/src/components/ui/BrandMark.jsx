import Image from "next/image";

export default function BrandMark({ size = 30 }) {
    return <Image src="/devsphere-logo.png" alt="" width={size} height={size} unoptimized
        style={{ display: "block", flexShrink: 0 }} />;
}
