import { EmptyState, PageHeader } from "@/components/shell/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const TABS = ["Goals", "Necessities", "Jobs", "Work"];

export default function Page() {
  return (
    <>
      <PageHeader title="Goals" />
      <div className="p-4 md:p-8">
        <Tabs defaultValue="Goals">
          <TabsList className="w-full flex-wrap md:w-fit">
            {TABS.map((t) => (
              <TabsTrigger key={t} value={t}>{t}</TabsTrigger>
            ))}
          </TabsList>
          {TABS.map((t) => (
            <TabsContent key={t} value={t}>
              <EmptyState name={t} />
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </>
  );
}
