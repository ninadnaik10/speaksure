import React from "react";
import Structure from "./layout/Structure";
import { BrowserRouter } from "react-router-dom";

const App: React.FC = () => {
  return (
    <BrowserRouter>
      <Structure />
    </BrowserRouter>
  );
};

export default App;
